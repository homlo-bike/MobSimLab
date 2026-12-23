/**
 * English messages of the save symbol beside the project name: the save status, the connection to the server and
 * the device's network (apps/web/src/workspace/SaveStatus.tsx). Merged into each language's dictionary; every
 * language has its own file next to this one.
 */
export const saveStatusEn = {
  "save.savedAt": "Saved at {time}",
  "save.notSaved": "Not saved",
  "save.notSavedYet": "Not saved yet",
  "save.noConnection": "No connection",
  "save.noServer": "No connection to the server.",
  "save.deviceOfflineShort": "Device offline",
  "save.deviceOffline": "This device is offline.",
  "save.reconnecting": "Reconnecting…",
  "save.connected": "Connected",
  "save.conflictShort": "Save conflict",
  "save.kept.one": "{count} drawing is kept on this device until it is saved.",
  "save.kept.other": "{count} drawings are kept on this device until they are saved.",
  "save.notKept.one": "{count} drawing is not kept on this device: keep this page open until it is saved.",
  "save.notKept.other":
    "{count} drawings are not kept on this device: keep this page open until they are saved.",
  "save.discarded": "Changes you dropped (Use theirs)",
  "save.bringBack": "Bring back: {drawing} ({time})",
  "save.details": "Saving and connection",
  "save.connection": "Connection",
  "save.changes": "Changes",
};

/** A language's save symbol messages: every key of the English ones. */
export type SaveStatusMessages = Record<keyof typeof saveStatusEn, string>;
