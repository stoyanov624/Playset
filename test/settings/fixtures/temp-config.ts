// Constants for the settings store tests: a Spotify client id, a setlist.fm key and two sets of
// Spotify tokens. Only the memory settings store is left, so nothing here touches the disk.

export const ENV_CLIENT_ID = "3f9a0c2e7b4d4e1f8a6b5c4d3e2f1a0b";
export const ENV_API_KEY = "sfm-env-key-111";

export const NOW = 1795716000000;
export const TOKENS = {
  refreshToken: "AQCr7Yh1...refresh",
  accessToken: "BQDj8Zk2...access",
  expiresAt: NOW + 3_600_000,
};
export const NEWER_TOKENS = {
  refreshToken: "AQRotated...refresh",
  accessToken: "BQNew222...access",
  expiresAt: NOW + 7_200_000,
};
