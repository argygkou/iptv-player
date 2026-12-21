mod catalogue;
mod commands;
mod epg;
mod error;
mod hls;
mod library;
mod player;
mod profiles;
mod proxy;
mod secrets;
mod state;
mod xtream;

use std::sync::Arc;

use tauri::Manager;

use crate::player::Player;
use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;

            let listener = std::net::TcpListener::bind(("127.0.0.1", 0))?;
            listener.set_nonblocking(true)?;
            let data_dir = app.path().app_data_dir()?;
            let state = Arc::new(AppState::new(listener.local_addr()?.port(), data_dir));
            app.manage(state.clone());
            let library = app.path().resource_dir()?.join(player::BUNDLED_LIBRARY);
            // iOS plays through AetherEngine instead (player/ios.rs).
            if !library.is_file() && cfg!(not(target_os = "ios")) {
                log::warn!("{} not found; using webview playback", library.display());
            }
            app.manage(Player::new(Some(library).filter(|path| path.is_file())));
            tauri::async_runtime::spawn(proxy::serve(listener, state));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::login,
            commands::restore_session,
            commands::sign_in_profile,
            commands::list_profiles,
            commands::remove_profile,
            commands::logout,
            commands::xtream,
            commands::catalogue_get,
            commands::catalogue_refresh,
            commands::platform,
            commands::stream_url,
            commands::catchup_url,
            commands::epg_guide,
            commands::library_get,
            commands::library_set_favourite,
            commands::library_record,
            commands::library_forget,
            commands::library_set_categories,
            player::player_progress,
            player::player_available,
            player::player_open,
            player::player_set_bounds,
            player::player_set_info,
            player::player_stop,
            player::player_control,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
