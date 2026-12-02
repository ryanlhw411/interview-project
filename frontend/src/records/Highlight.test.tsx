import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { displayBody, Highlight } from './Highlight';

const marks = (container: HTMLElement) => [...container.querySelectorAll('mark')].map((m) => m.textContent);

describe('Highlight', () => {
  it('shows plain text when there is no search term', () => {
    const { container } = render(<Highlight text="hello world" term="" />);
    expect(container.textContent).toBe('hello world');
    expect(marks(container)).toEqual([]);
  });

  it('marks every match, ignoring case, and keeps the original letters', () => {
    const { container } = render(<Highlight text="Enim est enim ENIM" term="enim" />);
    expect(container.textContent).toBe('Enim est enim ENIM');
    expect(marks(container)).toEqual(['Enim', 'enim', 'ENIM']);
  });

  it('treats regex characters in the term literally', () => {
    const { container } = render(<Highlight text="cost (50%) a.b axb" term="a.b" />);
    expect(marks(container)).toEqual(['a.b']);
    const { container: c2 } = render(<Highlight text="cost (50%)" term="(50%)" />);
    expect(marks(c2)).toEqual(['(50%)']);
  });

  it('marks nothing when the term is absent', () => {
    const { container } = render(<Highlight text="hello" term="zzz" />);
    expect(marks(container)).toEqual([]);
  });
});

describe('displayBody', () => {
  it('turns literal \\n sequences into line breaks', () => {
    expect(displayBody('line one\\nline two')).toBe('line one\nline two');
  });

  it('leaves other text unchanged', () => {
    expect(displayBody('no breaks here')).toBe('no breaks here');
  });
});
