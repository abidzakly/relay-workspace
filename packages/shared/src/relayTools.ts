/**
 * Relay's own tools for the voice assistant (the `relay` MCP server of the Jarvis chat): look things up across Relay
 * (merge requests, branches, board cards, builds, devices, chats) and do the two things that are free to do
 * by voice (boot an emulator, run a branch). They ride on the session's meetings token (`MeetingsToolsProfile.relay`).
 */
export const RELAY_MCP_NAME = 'relay';

/** Tools that only read. */
export const RELAY_READ_TOOLS = [
  'mrs_list',
  'mr_threads',
  'branches_recent',
  'cards_search',
  'builds_list',
  'devices_list',
  'chats_search',
  'chats_list',
  'chat_read',
  'pipelines_list',
  'api_routes',
] as const;

/**
 * Tools that act but never destroy: starting an emulator, putting a branch on the Mac and running the app on a
 * device, opening a page in the tab that heard the user, keeping the user's notes about how Jarvis should work, keeping its background reports quiet about one chat or MR. Pre-approved (the user asked for them out loud); everything that changes data waits for the confirm gate.
 */
export const RELAY_ACTION_TOOLS = [
  'emulator_boot',
  'branch_run',
  'open_page',
  'ui_language',
  'ui_appearance',
  'notes_list',
  'note_save',
  'note_forget',
  'chat_action',
  'report_quiet',
  'report_unquiet',
  'report_quiets_list',
] as const;

/**
 * Tools that change data in Relay (a comment on an MR, an approval, a card's status, a chat, a build,
 * a pipeline, an MR's lifecycle). They never change anything
 * themselves: a call only proposes the change, and Relay runs it after the user's own spoken yes (the confirm gate).
 */
export const RELAY_WRITE_TOOLS = [
  'mr_note',
  'mr_reply',
  'mr_approve',
  'card_set_status',
  'chat_start',
  'session_prompt',
  'chat_answer',
  'session_interrupt',
  'session_stop',
  'build_start',
  'build_retry',
  'build_send_qa',
  'pipeline_run',
  'pipeline_retry',
  'mr_create',
  'mr_merge',
  'mr_close',
  'relay_api',
] as const;

export const RELAY_TOOLS = [
  ...RELAY_READ_TOOLS,
  ...RELAY_ACTION_TOOLS,
  ...RELAY_WRITE_TOOLS,
] as const;
export type RelayToolName = (typeof RELAY_TOOLS)[number];
