// Tool results on their way to an OpenAI-compatible endpoint.
//
// Older cached clients may echo a tool's name on `role: 'tool'` messages.
// OpenAI's tool messages have no `name` (role, content, tool_call_id), and
// strict compatible endpoints refuse it (TraceApps/nutritrace#259), so it
// comes off before the messages go out.

/** The messages as an OpenAI-compatible endpoint accepts them. */
export function toolMessagesForOpenAI(messages) {
  return messages.map(m => {
    if (m?.role !== 'tool' || !('name' in m)) return m;
    const { name: _name, ...rest } = m;
    return rest;
  });
}
