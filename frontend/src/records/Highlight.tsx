/**
 * Shows `text` with every case-insensitive occurrence of `term` wrapped in <mark>,
 * so users can see why a row matched their search.
 */
export function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;

  // Escape regex special characters so a search like "a.b" or "(x" is matched literally.
  const pattern = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  const parts = text.split(pattern);

  return (
    <>
      {parts.map((part, i) =>
        // split() with a capturing group puts the matches at odd indexes.
        i % 2 === 1 ? <mark key={i}>{part}</mark> : part,
      )}
    </>
  );
}

/**
 * The sample data stores line breaks as the two characters "\" and "n".
 * Show them as real line breaks. Display only: the stored data is not changed.
 */
export function displayBody(body: string): string {
  return body.replace(/\\n/g, '\n');
}
