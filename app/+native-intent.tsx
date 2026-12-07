// Rewrites incoming links before Expo Router matches them to a route.
// Anime share links are myanimedex.com/a/<id> because /anime/<slug>/ is taken by the website's SEO pages;
// list links (myanimedex.com/lists/<id>) already match app/lists/[id].tsx. Every other link passes through.
import { DEV_OFFLINE_PATH, expireStoredSessionForTesting, setDevOffline } from '../lib/devOffline';
import { supabase } from '../lib/supabase';

const ANIME_SHARE = /^(?:https?:\/\/(?:www\.)?myanimedex\.com)?\/a\/([^/?#]+)/i;

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  try {
    // Development only: myanimedex://dev-offline/on|off simulates losing the connection
    const devOffline = __DEV__ ? path.match(DEV_OFFLINE_PATH) : null;
    if (devOffline) {
      const action = devOffline[1].toLowerCase();
      if (action === 'expire') expireStoredSessionForTesting((supabase.auth as any).storageKey);
      else setDevOffline(action === 'on');
      // While the app is open an empty path means "don't navigate": stay on the current screen
      return initial ? '/' : '';
    }
    const match = path.match(ANIME_SHARE);
    return match ? `/anime/${match[1]}` : path;
  } catch {
    return path;
  }
}
