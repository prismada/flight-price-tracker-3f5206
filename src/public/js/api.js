// Streaming API helpers

async function* streamFromEndpoint(endpoint, body) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    throw new Error('Request failed');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (line.trim()) {
        try {
          yield JSON.parse(line);
        } catch {}
      }
    }
  }
}

// Phase 1: Plan - discover + specgen
export async function* streamPlan(prompt) {
  yield* streamFromEndpoint('/api/plan', { prompt });
}

// Phase 2: Build - generate + deploy
export async function* streamBuild(plan) {
  yield* streamFromEndpoint('/api/build', { plan });
}

// Legacy: combined flow
export async function* streamRequest(query) {
  yield* streamFromEndpoint('/chat', { message: query });
}
