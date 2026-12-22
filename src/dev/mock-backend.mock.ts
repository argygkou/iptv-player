/**
 * Fake Tauri backend for `npm run start:mock`: lets the UI run in a plain
 * browser with made-up channels, EPG, movies and series. Never bundled in
 * production builds.
 */
const SAMPLE_VIDEO = 'https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';
const now = Math.floor(Date.now() / 1000);

const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

const art = (label: string, hue: number, ratio: [number, number] = [2, 3]) => {
  const [w, h] = [ratio[0] * 100, ratio[1] * 100];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="hsl(${hue} 60% 45%)"/><stop offset="1" stop-color="hsl(${hue + 40} 60% 18%)"/>` +
    `</linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>` +
    `<text x="50%" y="50%" fill="white" font-family="sans-serif" font-size="${w / 9}" text-anchor="middle">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

const category = (id: string, name: string) => ({
  category_id: id,
  category_name: name,
  parent_id: 0,
});

const liveCategories = [
  category('1', 'Greece | News'),
  category('2', 'Greece | Entertainment'),
  category('3', 'UK | Sports'),
  category('4', 'Documentaries'),
  category('5', 'UK | News'),
  category('6', '|DE| Sport'),
  category('7', '|DE| Kinder'),
  category('8', 'Greece | Sports'),
];
/** Many small categories, like a real panel's 100+, to preview the drawer. */
const COUNTRIES = ['FR', 'IT', 'ES', 'PT', 'NL', 'PL', 'TR', 'AR', 'US', 'CA', 'SE', 'AL', 'RO'];
const GENRES = [
  'News',
  'Sports',
  'Movies',
  'Kids',
  'Music',
  'Documentaries',
  'Entertainment',
  'Local',
];
const moreLiveCategories = COUNTRIES.flatMap((country, ci) =>
  GENRES.map((genre, gi) => category(String(100 + ci * 10 + gi), `${country} | ${genre}`)),
);
const liveStreams = [
  ...liveCategories.flatMap((c, ci) =>
    Array.from({ length: 12 }, (_, i) => ({
      num: ci * 12 + i,
      name: `${c.category_name.split('|').pop()!.trim()} ${i + 1} HD`,
      stream_id: 100 + ci * 12 + i,
      stream_icon: art(`CH${ci * 12 + i + 1}`, (ci * 70 + i * 9) % 360, [4, 3]),
      epg_channel_id: `ch${ci * 12 + i}`,
      category_id: c.category_id,
      // The news channels have catch-up, to preview recordings.
      tv_archive: c.category_id === '1' ? 1 : 0,
      tv_archive_duration: c.category_id === '1' ? 3 : 0,
    })),
  ),
  ...moreLiveCategories.flatMap((c, ci) =>
    Array.from({ length: 2 }, (_, i) => ({
      num: 1000 + ci * 2 + i,
      name: `${c.category_name.replace(' | ', ' ')} ${i + 1}`,
      stream_id: 30000 + ci * 2 + i,
      stream_icon: art(`${c.category_name.slice(0, 2)}${i + 1}`, (ci * 37) % 360, [4, 3]),
      epg_channel_id: `more${ci * 2 + i}`,
      category_id: c.category_id,
      tv_archive: 0,
      tv_archive_duration: 0,
    })),
  ),
];
liveCategories.push(...moreLiveCategories);

const shows = [
  'Morning Briefing',
  'World Report',
  'Match Day Live',
  'Nature Uncovered',
  'Late Show',
  'Cooking Duel',
  'Film Night',
  'Tech Today',
];
const epg = (streamId: number, limit: number) => {
  const offset = (streamId % 6) * 600;
  return {
    epg_listings: Array.from({ length: limit }, (_, k) => {
      const start = now - 3600 + offset + k * 2700;
      const title = shows[(streamId + k) % shows.length];
      return {
        id: `${streamId}-${k}`,
        epg_id: '1',
        channel_id: `ch${streamId}`,
        title: b64(title),
        description: b64(`An episode of ${title}. Mock guide data.`),
        start_timestamp: String(start),
        stop_timestamp: String(start + 2700),
      };
    }),
  };
};

/** Full-guide programmes of `epg_channel_id` `chN` (stream `100 + N`) overlapping from..to. */
const guide = (channel: string, from: number, to: number) => {
  const streamId = 100 + Number(channel.slice(2));
  const offset = (streamId % 6) * 600;
  const first = Math.floor((from - offset) / 2700);
  const list = [];
  for (let k = first; offset + k * 2700 < to; k++) {
    const start = offset + k * 2700;
    const title = shows[(((streamId + k) % shows.length) + shows.length) % shows.length];
    list.push({
      start,
      end: start + 2700,
      title,
      description: `An episode of ${title}. Mock guide data.`,
    });
  }
  return list.filter((p) => p.end > from);
};

const movieCategories = [
  category('10', 'Action'),
  category('11', 'Comedy'),
  category('12', 'Drama'),
];
const movies = movieCategories.flatMap((c, ci) =>
  Array.from({ length: 40 }, (_, i) => ({
    num: i,
    name: `${c.category_name} Movie ${i + 1}`,
    stream_id: 1000 + ci * 100 + i,
    stream_icon: art(`${c.category_name} ${i + 1}`, (ci * 110 + i * 7) % 360),
    rating: (5 + (i % 5)).toFixed(1),
    category_id: c.category_id,
    container_extension: 'mp4',
    added: String(now),
  })),
);

const seriesCategories = [category('20', 'Crime'), category('21', 'Sci-Fi')];
const series = seriesCategories.flatMap((c, ci) =>
  Array.from({ length: 16 }, (_, i) => ({
    num: i,
    name: `${c.category_name} Series ${i + 1}`,
    series_id: 5000 + ci * 100 + i,
    cover: art(`${c.category_name} ${i + 1}`, (ci * 150 + i * 11) % 360),
    plot: 'A mock series used to preview the UI without a provider.',
    cast: 'Jane Doe, John Roe',
    director: 'A. Director',
    genre: c.category_name,
    releaseDate: '2024',
    rating: '8.1',
    backdrop_path: [],
    category_id: c.category_id,
  })),
);

const PROFILES_KEY = 'iptv.mock.profiles';
interface MockProfiles {
  activeProfileId: string | null;
  profiles: { id: string; name: string; server: string; username: string }[];
}
const loadProfiles = (): MockProfiles =>
  JSON.parse(localStorage.getItem(PROFILES_KEY) ?? 'null') ?? {
    activeProfileId: null,
    profiles: [],
  };
const saveProfiles = (data: MockProfiles) =>
  localStorage.setItem(PROFILES_KEY, JSON.stringify(data));

const account = (username: string) => ({
  user_info: {
    username,
    status: 'Active',
    exp_date: String(now + 86400 * 120),
    is_trial: '0',
    active_cons: '0',
    max_connections: '2',
    allowed_output_formats: ['ts', 'm3u8'],
  },
  server_info: { url: 'mock', port: '80', timezone: 'UTC', time_now: '' },
});

const signInSaved = (id: string) => {
  const data = loadProfiles();
  const profile = data.profiles.find((p) => p.id === id);
  if (!profile) {
    throw 'Unknown profile';
  }
  saveProfiles({ ...data, activeProfileId: id });
  return { account: account(profile.username), profile };
};

/** One library for the mock, kept across reloads; the app keeps one per profile. */
const LIBRARY_KEY = 'iptv.mock.library';
interface MockItem {
  kind: string;
  id: string;
  [field: string]: unknown;
}
interface MockLibrary {
  favourites: (MockItem & { addedAt: number })[];
  history: (MockItem & { watchedAt: number; position: number; duration: number })[];
  categories: Record<string, unknown>;
}
const loadLibrary = (): MockLibrary => ({
  favourites: [],
  history: [],
  categories: {},
  ...JSON.parse(localStorage.getItem(LIBRARY_KEY) ?? 'null'),
});
const updateLibrary = (change: (library: MockLibrary) => void): MockLibrary => {
  const library = loadLibrary();
  change(library);
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
  return library;
};
const same = (a: MockItem) => (b: MockItem) => a.kind === b.kind && a.id === b.id;
const seconds = () => Math.floor(Date.now() / 1000);

type Args = Record<string, any>;
const handlers: Record<string, (args: Args) => unknown> = {
  login: ({ server, username, remember }) => {
    const data = loadProfiles();
    if (!remember) {
      saveProfiles({ ...data, activeProfileId: null });
      return { account: account(username), profile: null };
    }
    let profile = data.profiles.find((p) => p.server === server && p.username === username);
    if (!profile) {
      profile = {
        id: Math.random().toString(16).slice(2),
        name: `${username}@${server}`,
        server,
        username,
      };
      data.profiles.push(profile);
    }
    saveProfiles({ ...data, activeProfileId: profile.id });
    return { account: account(username), profile };
  },
  restore_session: () => {
    const { activeProfileId } = loadProfiles();
    return activeProfileId ? signInSaved(activeProfileId) : null;
  },
  sign_in_profile: ({ id }) => signInSaved(id),
  list_profiles: () => loadProfiles().profiles,
  remove_profile: ({ id }) => {
    const data = loadProfiles();
    saveProfiles({
      activeProfileId: data.activeProfileId === id ? null : data.activeProfileId,
      profiles: data.profiles.filter((p) => p.id !== id),
    });
    return null;
  },
  logout: () => {
    saveProfiles({ ...loadProfiles(), activeProfileId: null });
    return null;
  },
  stream_url: () => SAMPLE_VIDEO,
  catchup_url: () => SAMPLE_VIDEO,
  epg_guide: ({ channels, from, to }) => ({
    updatedAt: now,
    programmes: Object.fromEntries(
      (channels as string[])
        .filter((id) => /^ch\d+$/.test(id))
        .map((id) => [id, guide(id, from, to)]),
    ),
  }),
  library_get: () => loadLibrary(),
  library_set_favourite: ({ item, favourite }) =>
    updateLibrary((library) => {
      const rest = library.favourites.filter((f) => !same(item)(f));
      const existing = library.favourites.find(same(item));
      library.favourites = favourite
        ? existing
          ? library.favourites.map((f) => (same(item)(f) ? { ...f, ...item } : f))
          : [{ ...item, addedAt: seconds() }, ...rest]
        : rest;
    }),
  library_record: ({ item, position, duration }) =>
    updateLibrary((library) => {
      const previous = library.history.find(same(item));
      library.history = [
        {
          ...item,
          watchedAt: seconds(),
          position: position ?? previous?.position ?? 0,
          duration: duration ?? previous?.duration ?? 0,
        },
        ...library.history.filter((w) => !same(item)(w)),
      ].slice(0, 200);
    }),
  library_forget: ({ items }) =>
    updateLibrary((library) => {
      const refs = items as { kind: string; id: string }[];
      library.history = library.history.filter((w) => !refs.some((ref) => same(ref)(w)));
    }),
  library_set_categories: ({ catalogue, prefs }) =>
    updateLibrary((library) => {
      library.categories = { ...library.categories, [catalogue as string]: prefs };
    }),
  // Native playback needs libmpv in the desktop app; the mock uses the webview
  // player, or a stand-in for the iOS player with `?ios` in the URL.
  player_available: () => IOS,
  ...fakeIosPlayer(),
  'plugin:app|version': () => '0.0.0-mock',
  platform: () => (IOS ? 'ios' : 'macos'),
  // The real updater would find no newer release for a dev build either.
  'plugin:updater|check': () => null,
  catalogue_get: ({ list }) => catalogue(list),
  // Slow enough to see the refresh indicator.
  catalogue_refresh: async ({ list }) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return { ...catalogue(list), items: null };
  },
  xtream: ({ action, query = {} }) => {
    switch (action) {
      case 'get_short_epg':
        return epg(Number(query.streamId), query.limit ?? 4);
      case 'get_vod_info': {
        const movie = movies.find((m) => String(m.stream_id) === query.vodId)!;
        return {
          info: {
            movie_image: movie.stream_icon,
            plot: 'A mock movie used to preview the UI. Playback uses a public sample video.',
            cast: 'Jane Doe, John Roe',
            genre: 'Mock',
            releasedate: '2024-05-01',
            duration: '01:42:00',
            rating: movie.rating,
          },
          movie_data: { ...movie },
        };
      }
      case 'get_series_info': {
        const show = series.find((s) => String(s.series_id) === query.seriesId)!;
        const episodes = Object.fromEntries(
          [1, 2, 3].map((season) => [
            String(season),
            Array.from({ length: 8 }, (_, i) => ({
              id: Number(show.series_id) * 100 + season * 10 + i,
              episode_num: i + 1,
              title: `Episode ${i + 1}`,
              container_extension: 'mp4',
              season,
              info: {
                duration: '00:48:00',
                movie_image: art(`S${season}E${i + 1}`, (season * 60 + i * 15) % 360, [16, 9]),
              },
            })),
          ]),
        );
        return { info: show, seasons: [], episodes };
      }
      default:
        throw `Mock backend: unknown action ${action}`;
    }
  },
};

/** Like the backend's cache: every list is fresh, and a refresh finds no change. */
function catalogue(list: string) {
  const lists: Record<string, unknown[]> = {
    live_categories: liveCategories,
    live_streams: liveStreams,
    vod_categories: movieCategories,
    vod_streams: movies,
    series_categories: seriesCategories,
    series,
  };
  const items = lists[list];
  if (!items) {
    throw `Mock backend: unknown list ${list}`;
  }
  return { updatedAt: seconds(), stale: false, items };
}

/**
 * The iOS player for `?ios`: a <video> behind the page, where the native view
 * would be, that reports like PlayerHost.swift, with made-up tracks and cues.
 */
function fakeIosPlayer(): Record<string, (args: Args) => unknown> {
  let video: HTMLVideoElement | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let generation = 0;
  let live = false;
  let [audioId, subtitleId] = [1, null as number | null];
  let pip = false;
  const place = ({ rect, visible }: Args) => {
    if (!video) {
      return;
    }
    video.hidden = !visible;
    Object.assign(video.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  };
  const report = () => {
    if (!video) {
      return;
    }
    const phase = video.ended
      ? 'ended'
      : video.readyState < 3
        ? 'loading'
        : video.paused
          ? 'paused'
          : 'playing';
    emit('player://state', {
      generation,
      phase,
      position: video.currentTime,
      duration: live || !Number.isFinite(video.duration) ? null : video.duration,
      canSeek: !live,
      audio: [
        { id: 1, label: 'English · AAC' },
        { id: 2, label: 'Greek · AC3' },
      ],
      audioId,
      subtitles: [{ id: 3, label: 'English · SUBRIP' }],
      subtitleId,
      canPip: true,
      pip,
    });
    const line = Math.floor(video.currentTime / 4) % 2 === 0 ? 'A made-up subtitle line.' : '';
    emit('player://subtitle', { generation, text: subtitleId ? line : '' });
  };
  return {
    player_open: ({ media, bounds }) => {
      if (!video) {
        const backdrop = document.createElement('div');
        Object.assign(backdrop.style, {
          position: 'fixed',
          inset: '0',
          zIndex: '-2',
          background: '#0e1116',
          visibility: 'visible',
        });
        video = document.createElement('video');
        Object.assign(video.style, {
          position: 'fixed',
          zIndex: '-1',
          background: '#000',
          // Like the native view, it is not part of the page, which hides in fullscreen.
          visibility: 'visible',
        });
        video.muted = true;
        video.playsInline = true;
        document.body.append(backdrop, video);
      }
      ({ generation, live } = media);
      video.src = media.url;
      video.currentTime = media.start ?? 0;
      void video.play();
      place(bounds);
      clearInterval(timer);
      timer = setInterval(report, 500);
    },
    player_set_bounds: ({ bounds }) => place(bounds),
    player_set_info: () => undefined,
    player_progress: () =>
      video && !video.hidden ? { position: video.currentTime, duration: video.duration } : null,
    player_control: ({ control }) => {
      if (!video) {
        return;
      }
      switch (control.action) {
        case 'play':
          return void video.play();
        case 'pause':
          return video.pause();
        case 'seek':
          video.currentTime = control.position;
          return;
        case 'audio':
          audioId = control.id;
          return;
        case 'subtitle':
          subtitleId = control.id;
          return;
        case 'pip':
          pip = !pip;
          return;
      }
    },
    player_stop: () => {
      clearInterval(timer);
      video?.pause();
      video?.removeAttribute('src');
      if (video) {
        video.hidden = true;
      }
    },
  };
}

const IOS = new URLSearchParams(location.search).has('ios');

/** Enough of Tauri's event plugin for `listen` and for the mock to emit. */
const callbacks = new Map<number, (event: unknown) => void>();
const listeners: { event: string; handler: number }[] = [];
let nextCallback = 1;
handlers['plugin:event|listen'] = ({ event, handler }) => {
  listeners.push({ event, handler });
  return handler;
};
handlers['plugin:event|unlisten'] = () => undefined;
function emit(event: string, payload: unknown): void {
  for (const listener of listeners.filter((l) => l.event === event)) {
    callbacks.get(listener.handler)?.({ event, id: listener.handler, payload });
  }
}

(window as any).__TAURI_INTERNALS__ = {
  transformCallback: (callback: (event: unknown) => void) => {
    const id = nextCallback++;
    callbacks.set(id, callback);
    return id;
  },
  invoke: async (cmd: string, args: Args = {}) => {
    const handler = handlers[cmd];
    if (!handler) {
      throw `Mock backend: unknown command ${cmd}`;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    return handler(args);
  },
};
console.info('[mock] Fake Tauri backend installed; sign in with any values.');
