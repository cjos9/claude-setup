// The user's merge word: a prompt that is exactly "merge" asks Claude to merge the current
// branch's request now. Anything else ("merge it", "don't merge") is an ordinary prompt.

export function isMergeWord(prompt) {
  return typeof prompt === "string" && prompt.trim().toLowerCase() === "merge";
}

// The UserPromptSubmit output that hands Claude the merge steps.
export function mergeContext(steps) {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: `flow: the user wrote merge. Merge the current branch's request now, following these steps:\n\n${steps}`,
    },
  });
}
