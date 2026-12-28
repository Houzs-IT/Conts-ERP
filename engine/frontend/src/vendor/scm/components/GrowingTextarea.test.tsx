import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GrowingTextarea } from './GrowingTextarea';

afterEach(cleanup);

describe('GrowingTextarea', () => {
  it('sizes itself from a hidden copy of the whole text, line breaks included', () => {
    const remark = 'Matt white, soft close hinges\nSink cut-out 200 mm to the left';
    render(<GrowingTextarea aria-label="Remarks" className="control" value={remark} onChange={() => {}} />);
    const field = screen.getByLabelText<HTMLTextAreaElement>('Remarks');
    expect(field.value).toBe(remark);
    const mirror = field.nextElementSibling;
    expect(mirror?.getAttribute('data-text')).toBe(remark);
    expect(mirror?.getAttribute('aria-hidden')).toBe('true');
    expect(mirror?.className).toContain('control');
  });

  it('sizes an empty box from its hint', () => {
    render(<GrowingTextarea aria-label="Remarks" placeholder="Anything the supplier flagged" value="" onChange={() => {}} />);
    expect(screen.getByLabelText('Remarks').nextElementSibling?.getAttribute('data-text')).toBe('Anything the supplier flagged');
  });

  it('reports what is typed', () => {
    const onChange = vi.fn();
    render(<GrowingTextarea aria-label="Remarks" value="" onChange={(event) => onChange(event.target.value)} />);
    fireEvent.change(screen.getByLabelText('Remarks'), { target: { value: 'Matt white' } });
    expect(onChange).toHaveBeenCalledWith('Matt white');
  });
});
