// Canonical unsigned registration manifest for webOS TVs.
//
// LG TV firmware rejects the historical signed `com.lge.test` manifest with
// "403 Pairing rejected: blacklisted certificate detected". An unsigned manifest
// whose outer permission list merges the elevated permissions pairs without the
// blacklisted certificate; the user accepts the permission prompt on the TV.
// Source: home-assistant-libs/aiowebostv pull request 719 (handshake.py).

export const PERMISSIONS = [
  "APP_TO_APP",
  "CLOSE",
  "CONTROL_AUDIO",
  "CONTROL_DISPLAY",
  "CONTROL_INPUT_JOYSTICK",
  "CONTROL_INPUT_MEDIA_PLAYBACK",
  "CONTROL_INPUT_MEDIA_RECORDING",
  "CONTROL_INPUT_TEXT",
  "CONTROL_INPUT_TV",
  "CONTROL_MOUSE_AND_KEYBOARD",
  "CONTROL_POWER",
  "CONTROL_TV_SCREEN",
  "LAUNCH",
  "LAUNCH_WEBAPP",
  "READ_APP_STATUS",
  "READ_COUNTRY_INFO",
  "READ_CURRENT_CHANNEL",
  "READ_INPUT_DEVICE_LIST",
  "READ_INSTALLED_APPS",
  "READ_LGE_SDX",
  "READ_LGE_TV_INPUT_EVENTS",
  "READ_NETWORK_STATE",
  "READ_NOTIFICATIONS",
  "READ_POWER_STATE",
  "READ_RUNNING_APPS",
  "READ_SETTINGS",
  "READ_TV_CHANNEL_LIST",
  "READ_TV_CURRENT_TIME",
  "READ_UPDATE_INFO",
  "SEARCH",
  "TEST_OPEN",
  "TEST_PROTECTED",
  "TEST_SECURE",
  "UPDATE_FROM_REMOTE_APP",
  "WRITE_NOTIFICATION_ALERT",
  "WRITE_NOTIFICATION_TOAST",
  "WRITE_SETTINGS",
];

export const MANIFEST = {
  appVersion: "1.1",
  manifestVersion: 1,
  permissions: [...PERMISSIONS],
};

export const REGISTER_ID = "register_0";

export interface RegisterMessage {
  id: string;
  type: "register";
  payload: {
    "client-key": string | null;
    forcePairing: false;
    manifest: typeof MANIFEST;
    pairingType: "PROMPT";
  };
}

export function buildRegisterMessage(clientKey?: string): RegisterMessage {
  return {
    id: REGISTER_ID,
    type: "register",
    payload: {
      "client-key": clientKey ?? null,
      forcePairing: false,
      manifest: MANIFEST,
      pairingType: "PROMPT",
    },
  };
}
