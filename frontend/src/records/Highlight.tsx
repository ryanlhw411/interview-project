export function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;

  const pattern = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  const parts = text.split(pattern);

  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? <mark key={i}>{part}</mark> : part,
      )}
    </>
  );
}

export function displayBody(body: string): string {
  return body.replace(/\\n/g, '\n');
}
