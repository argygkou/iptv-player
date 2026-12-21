// Hands the Swift player host (PlayerHost.swift) to the Rust side before main()
// runs. Rust cannot link against the app's own Swift code, as the Rust library
// is built first, so it keeps these function pointers instead; without them
// (a build without this folder) the app falls back to the webview player.

#include <stdbool.h>

typedef void (*iptv_player_emit)(const char *json);

bool iptv_player_attach(void *webview, iptv_player_emit emit);
void iptv_player_send(const char *json);

// Must match `Host` in src-tauri/src/player/ios.rs.
struct iptv_player_host {
  bool (*attach)(void *webview, iptv_player_emit emit);
  void (*send)(const char *json);
};

void infinite_iptv_register_player(const struct iptv_player_host *host);

__attribute__((constructor)) static void register_player(void) {
  static const struct iptv_player_host host = {iptv_player_attach, iptv_player_send};
  infinite_iptv_register_player(&host);
}
