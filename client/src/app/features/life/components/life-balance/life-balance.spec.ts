import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LensApiService, type LifeDimension } from '../../../../core/services/lens-api.service';
import { LifeBalance } from './life-balance';

const personalGrowth: LifeDimension = {
  id: 1, name: 'Personal growth', color: '#5483bf',
  description: 'Reflect on your habits.', createdAt: '2026-12-22T00:00:00Z', updatedAt: '2026-12-22T00:00:00Z',
};

describe('LifeBalance', () => {
  const api = {
    listLifeDimensions: vi.fn(),
    listLifeGoals: vi.fn(),
    reorderLifeDimensions: vi.fn(),
    createLifeDimension: vi.fn(),
    updateLifeDimension: vi.fn(),
    deleteLifeDimension: vi.fn(),
  };
  let fixture: ComponentFixture<LifeBalance>;
  let page: HTMLElement;
  let dialog: HTMLDialogElement;
  let orderDialog: HTMLDialogElement;

  beforeEach(() => {
    vi.resetAllMocks();
    api.listLifeDimensions.mockReturnValue(of({ dimensions: [personalGrowth] }));
    api.listLifeGoals.mockReturnValue(of({ goals: [] }));
    TestBed.configureTestingModule({
      imports: [LifeBalance],
      providers: [{ provide: LensApiService, useValue: api }],
    });
    fixture = TestBed.createComponent(LifeBalance);
    fixture.detectChanges();
    page = fixture.nativeElement;
    dialog = page.querySelector('dialog[aria-labelledby="dimension-dialog-title"]')!;
    orderDialog = page.querySelector('dialog[aria-labelledby="order-dialog-title"]')!;
    for (const modal of [dialog, orderDialog]) {
      Object.assign(modal, {
        showModal: () => { modal.open = true; },
        close: () => { modal.open = false; },
      });
    }
  });

  function button(text: string, scope = page): HTMLButtonElement {
    return Array.from(scope.querySelectorAll('button')).find(
      (candidate) => candidate.textContent.trim() === text,
    )!;
  }

  it('opens an accordion from its number or legend while only the pencil opens the editor', async () => {
    expect(page.querySelector('.wheel')?.getAttribute('aria-label')).toContain('1 slice');
    expect(page.querySelector('#life-dimension-1 .dimension-toggle')?.textContent).toContain('Personal growth');
    const newDimension = { ...personalGrowth, id: 16, name: 'Music', color: '#a419d1', description: '' };
    api.createLifeDimension.mockReturnValue(of({ dimension: newDimension }));
    button('Add dimension').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(dialog.querySelector('textarea')).toBeNull();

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
    expect(page.querySelector('.wheel')?.getAttribute('aria-label')).toContain('2 equal slices');
    expect(dialog.open).toBe(false);
    const section = page.querySelector('#life-dimension-16')!;
    const toggle = section.querySelector<HTMLButtonElement>('.dimension-toggle')!;
    const edit = section.querySelector<HTMLButtonElement>('.dimension-section-actions button')!;
    const goalsPanel = section.querySelector<HTMLElement>('#life-dimension-goals-16')!;
    expect(section.querySelector('.dimension-section-header dt')?.textContent).toBe('Order ID');
    expect(section.querySelector('.dimension-section-header code')?.textContent).toBe('2');
    expect(goalsPanel.hidden).toBe(true);
    edit.click();
    fixture.detectChanges();
    expect(dialog.open).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(api.listLifeGoals).not.toHaveBeenCalled();
    button('Cancel', dialog).click();
    fixture.detectChanges();

    page.querySelector<HTMLButtonElement>('[aria-label="Open Music, order 2"]')!.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(goalsPanel.hidden).toBe(false);
    expect(dialog.open).toBe(false);
    expect(api.listLifeGoals).toHaveBeenCalledExactlyOnceWith(16);

    const description = 'Make time to practice music.';
    api.updateLifeDimension.mockReturnValue(of({
      dimension: { ...newDimension, name: 'Playing music', description },
    }));
    edit.click();
    fixture.detectChanges();
    await fixture.whenStable();
    name.value = 'Playing music';
    name.dispatchEvent(new Event('input'));
    const descriptionField = dialog.querySelector('textarea')!;
    descriptionField.value = description;
    descriptionField.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save changes', dialog).click();
    fixture.detectChanges();

    expect(api.updateLifeDimension).toHaveBeenCalledExactlyOnceWith(16, { name: 'Playing music', color: '#a419d1', description });
    expect(goalsPanel.querySelector('.dimension-description')?.textContent).toBe(description);
    expect(page.querySelector('.balance-card')?.textContent).not.toContain(description);
    expect(page.querySelector('[aria-label="Edit Playing music"]')).toBeTruthy();
    expect(page.querySelector('#life-dimension-16')).toBe(section);
    expect(toggle.textContent).toContain('Playing music');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    page.querySelector<HTMLButtonElement>('[aria-label="Open Personal growth"]')!.click();
    fixture.detectChanges();
    expect(goalsPanel.hidden).toBe(true);
    expect(goalsPanel.querySelector('.dimension-description')).toBeNull();
    expect(page.querySelector('#life-dimension-1 .dimension-description')?.textContent).toBe(personalGrowth.description);
    expect(page.querySelector('#life-dimension-1 .dimension-toggle')?.getAttribute('aria-expanded')).toBe('true');
    expect(dialog.open).toBe(false);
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
    expect(page.querySelector('.wheel')).toBeNull();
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

  it('updates the chart, legend, and accordion order only after saving', () => {
    const health = { ...personalGrowth, id: 2, name: 'Physical health' };
    api.listLifeDimensions.mockReturnValue(of({ dimensions: [personalGrowth, health] }));
    fixture.componentInstance.load();
    fixture.detectChanges();
    button('Reorder').click();
    fixture.detectChanges();
    const move = orderDialog.querySelector<HTMLButtonElement>('[aria-label="Move Physical health up"]')!;
    move.click();
    fixture.detectChanges();
    expect(page.querySelector('.dimension-section')?.id).toBe('life-dimension-1');
    button('Cancel', orderDialog).click();
    fixture.detectChanges();
    expect(api.reorderLifeDimensions).not.toHaveBeenCalled();

    api.reorderLifeDimensions.mockReturnValue(of({ dimensions: [health, personalGrowth] }));
    button('Reorder').click();
    fixture.detectChanges();
    expect(button('Save order', orderDialog).disabled).toBe(true);
    orderDialog.querySelector<HTMLButtonElement>('[aria-label="Move Physical health up"]')!.click();
    fixture.detectChanges();
    button('Save order', orderDialog).click();
    fixture.detectChanges();

    expect(api.reorderLifeDimensions).toHaveBeenCalledExactlyOnceWith([2, 1]);
    expect(orderDialog.open).toBe(false);
    expect(page.querySelector('.dimension-section')?.id).toBe('life-dimension-2');
    expect(page.querySelector('#life-dimension-2 code')?.textContent).toBe('1');
    expect(page.querySelector('#life-dimension-1 code')?.textContent).toBe('2');
    expect(page.querySelector('.dimensions .dimension-name')?.textContent).toBe('Physical health');
    expect(fixture.componentInstance.wheel().entries.map(({ id }) => id)).toEqual([2, 1]);
  });

  it('keeps the draft priority for existing dimensions after a stale list response', () => {
    const health = { ...personalGrowth, id: 2, name: 'Physical health' };
    const family = { ...personalGrowth, id: 3, name: 'Family' };
    const music = { ...personalGrowth, id: 4, name: 'Music' };
    api.listLifeDimensions.mockReturnValue(of({ dimensions: [personalGrowth, health, family] }));
    fixture.componentInstance.load();
    api.reorderLifeDimensions.mockReturnValueOnce(
      throwError(() => ({
        status: 409,
        error: { dimensions: [personalGrowth, health, music], message: 'Review the list and try again.' },
      })),
    ).mockReturnValueOnce(of({ dimensions: [health, personalGrowth, music] }));
    fixture.detectChanges();
    button('Reorder').click();
    fixture.detectChanges();
    orderDialog.querySelector<HTMLButtonElement>('[aria-label="Move Physical health up"]')!.click();
    fixture.detectChanges();
    button('Save order', orderDialog).click();
    fixture.detectChanges();

    expect(orderDialog.open).toBe(true);
    expect(orderDialog.querySelector('[role="alert"]')?.textContent).toContain('Review the list');
    expect(fixture.componentInstance.orderDraft().map(({ id }) => id)).toEqual([2, 1, 4]);
    button('Save order', orderDialog).click();
    fixture.detectChanges();
    expect(api.reorderLifeDimensions.mock.calls).toEqual([[[2, 1, 3]], [[2, 1, 4]]]);
    expect(fixture.componentInstance.dimensions().map(({ id }) => id)).toEqual([2, 1, 4]);
  });
});
