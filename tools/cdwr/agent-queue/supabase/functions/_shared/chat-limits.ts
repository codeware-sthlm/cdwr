// The desk chat's limits, shared by the desk-chat function and the desk so a message the composer
// takes is one the function takes. No imports and no Deno globals: the desk bundles this file too

/** The longest message the desk may post, in characters after trimming */
export const CHAT_TEXT_MAX = 8000;
