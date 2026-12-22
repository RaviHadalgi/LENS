import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LensApiService, type LifeDimension } from '../../../../core/services/lens-api.service';
import { LifeBalance } from './life-balance';

const personalGrowth: LifeDimension = {
  id: 1, name: 'Personal growth', color: '#5483bf',
  createdAt: '2026-12-22T00:00:00Z', updatedAt: '2026-12-22T00:00:00Z',
};

describe('LifeBalance', () => {
  const api = {
    listLifeDimensions: vi.fn(),
    createLifeDimension: vi.fn(),
    updateLifeDimension: vi.fn(),
    deleteLifeDimension: vi.fn(),
  };
  let fixture: ComponentFixture<LifeBalance>;
  let page: HTMLElement;
  let dialog: HTMLDialogElement;

  beforeEach(() => {
    vi.resetAllMocks();
    api.listLifeDimensions.mockReturnValue(of({ dimensions: [personalGrowth] }));
    TestBed.configureTestingModule({
      imports: [LifeBalance],
      providers: [{ provide: LensApiService, useValue: api }],
    });
    fixture = TestBed.createComponent(LifeBalance);
    fixture.detectChanges();
    page = fixture.nativeElement;
    dialog = page.querySelector('dialog')!;
    Object.assign(dialog, {
      showModal: () => { dialog.open = true; },
      close: () => { dialog.open = false; },
    });
  });

  function button(text: string, scope = page): HTMLButtonElement {
    return Array.from(scope.querySelectorAll('button')).find(
      (candidate) => candidate.textContent.trim() === text,
    )!;
  }

  it('adds an accordion and keeps it open with its original ID after editing', async () => {
    expect(page.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('1 slice');
    expect(page.querySelector('#life-dimension-1 summary')?.textContent).toContain('Personal growth');
    const newDimension = { ...personalGrowth, id: 16, name: 'Music', color: '#a419d1' };
    api.createLifeDimension.mockReturnValue(of({ dimension: newDimension }));
    button('Add dimension').click();
    fixture.detectChanges();
    await fixture.whenStable();

    const name = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    const color = dialog.querySelector<HTMLInputElement>('input[type="color"]')!;
    name.value = 'Music';
    name.dispatchEvent(new Event('input'));
    color.value = '#a419d1';
    color.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Add dimension', dialog).click();
    fixture.detectChanges();

    expect(api.createLifeDimension).toHaveBeenCalledWith({ name: 'Music', color: '#a419d1' }, expect.any(String));
    expect(page.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('2 equal slices');
    expect(dialog.open).toBe(false);
    const section = page.querySelector<HTMLDetailsElement>('#life-dimension-16')!;
    section.querySelector('summary')!.click();
    expect(section.open).toBe(true);
    expect(section.querySelector('code')?.textContent).toBe('16');

    api.updateLifeDimension.mockReturnValue(of({ dimension: { ...newDimension, name: 'Playing music' } }));
    button('Edit dimension', section).click();
    fixture.detectChanges();
    await fixture.whenStable();
    name.value = 'Playing music';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save changes', dialog).click();
    fixture.detectChanges();

    expect(api.updateLifeDimension).toHaveBeenCalledExactlyOnceWith(16, { name: 'Playing music', color: '#a419d1' });
    expect(page.querySelector('[aria-label="Edit Playing music"]')).toBeTruthy();
    expect(page.querySelector('#life-dimension-16')).toBe(section);
    expect(section.querySelector('summary')?.textContent).toContain('Playing music');
    expect(section.open).toBe(true);
  });

  it('keeps a dimension on cancel and removes the last slice after confirmation', () => {
    api.deleteLifeDimension.mockReturnValue(of(undefined));
    page.querySelector<HTMLButtonElement>('[aria-label="Edit Personal growth"]')!.click();
    fixture.detectChanges();
    button('Delete dimension', dialog).click();
    fixture.detectChanges();
    button('Cancel', dialog).click();
    fixture.detectChanges();
    expect(api.deleteLifeDimension).not.toHaveBeenCalled();
    expect(page.querySelector('[aria-label="Edit Personal growth"]')).toBeTruthy();
    expect(page.querySelector('#life-dimension-1')).toBeTruthy();

    button('Delete dimension', dialog).click();
    fixture.detectChanges();
    button('Delete dimension', dialog).click();
    fixture.detectChanges();
    expect(api.deleteLifeDimension).toHaveBeenCalledExactlyOnceWith(1);
    expect(page.querySelector('[role="img"]')).toBeNull();
    expect(page.querySelector('#life-dimension-1')).toBeNull();
    expect(page.textContent).toContain('No dimensions yet');
  });

  it('reuses the creation request ID after a transient save failure', () => {
    const dimension = { ...personalGrowth, id: 16, name: 'Music' };
    api.createLifeDimension
      .mockReturnValueOnce(throwError(() => new Error('Temporary error')))
      .mockReturnValueOnce(of({ dimension }));
    fixture.componentInstance.openEditor();
    fixture.componentInstance.name.set('Music');
    fixture.componentInstance.save();
    fixture.detectChanges();
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('Could not save');
    fixture.componentInstance.save();
    fixture.detectChanges();
    expect(api.createLifeDimension.mock.calls[1]).toEqual(api.createLifeDimension.mock.calls[0]);
    expect(page.querySelector('[aria-label="Edit Music"]')).toBeTruthy();
  });
});
