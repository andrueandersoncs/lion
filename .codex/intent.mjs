// Never log a user prompt or load the planner on an unrelated turn.
const event = await Bun.stdin.json();
if (
  event.hook_event_name === "UserPromptSubmit" &&
  /^intent [a-f0-9]{64} [1-9]\d*$/.test(event.prompt)
) {
  let status;
  try {
    const { submitCodexBrief } = await import(
      "../packages/factory/src/codex-intent.ts"
    );
    const saved = await submitCodexBrief(event);
    if (saved?.selected) {
      status =
        "Factory saved the explicit policy choice. Read the current intent database before proceeding. No plan was approved.";
    }
  } catch {
    status =
      "Factory could not save this policy choice. Check the pending question, current revision and database. No plan was approved.";
  }
  if (status) {
    console.log(
      JSON.stringify({
        systemMessage: status,
        hookSpecificOutput: {
          hookEventName: "UserPromptSubmit",
          additionalContext: status,
        },
      })
    );
  }
}
