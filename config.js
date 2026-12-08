// Your Spotify app's Client ID. It is public (not a secret), so it is safe to commit.
// Create an app at https://developer.spotify.com/dashboard and paste its Client ID here.
export const SPOTIFY_CLIENT_ID = '';

// Must exactly match one of the Redirect URIs registered on the Spotify app.
export const REDIRECT_URI = location.origin + location.pathname.replace(/index\.html$/, '');
