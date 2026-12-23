import { TestBed } from '@angular/core/testing';
import { Odometer } from './odometer';

describe('Odometer (each digit rolls to its place)', () => {
  const show = async (value: number) => {
    const f = TestBed.createComponent(Odometer);
    f.componentRef.setInput('value', value);
    await f.whenStable();
    return f;
  };
  const offsets = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.strip')].map((s) => s.style.transform);

  it('shows one rolling strip per digit, moved to that digit, and reads the number aloud', async () => {
    const f = await show(751);
    const el = f.nativeElement as HTMLElement;
    expect(offsets(el)).toEqual(['translateY(-7em)', 'translateY(-5em)', 'translateY(-1em)']);
    expect(el.querySelector('.odo')!.getAttribute('aria-label')).toBe('751');
  });

  it('keeps the units strip the same element when the number grows a digit, so it rolls instead of being replaced', async () => {
    const f = await show(9);
    const units = (f.nativeElement as HTMLElement).querySelector('.strip');
    f.componentRef.setInput('value', 10);
    await f.whenStable();
    const strips = (f.nativeElement as HTMLElement).querySelectorAll('.strip');
    expect(strips.length).toBe(2);
    expect(strips[1]).toBe(units);
    expect(offsets(f.nativeElement)).toEqual(['translateY(-1em)', 'translateY(-10em)']); // 9 -> 0 goes on to the second 0
  });
});
