// Keep the stored spelling consistent for initial signup and later renames.
// Reject invisible formatting before trimming so embedded controls can't slip in.
const hidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
const reserved = /^(?:admin(?:istrator)?|moderator|system|eloquence(?:team|support)?|deleteduser\d*)$/i;

export function validateUsername(value) {
  if (typeof value !== "string" || hidden.test(value)) {
    return { error: "Use a visible username without hidden or control characters." };
  }
  const username = value.normalize("NFKC").trim().replace(/ +/g, " ");
  if (!username || username.length > 30) {
    return { error: "Choose a username between 1 and 30 characters." };
  }
  if (hidden.test(username) || !/[\p{L}\p{N}\p{P}\p{S}]/u.test(username)) {
    return { error: "Choose a username with visible characters." };
  }
  if (reserved.test(username.replace(/[ ._-]/g, ""))) {
    return { error: "That username is reserved. Please choose another." };
  }
  return { username };
}
