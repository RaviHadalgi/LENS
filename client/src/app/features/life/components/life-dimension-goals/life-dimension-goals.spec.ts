import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LensApiService, type LifeGoal } from '../../../../core/services/lens-api.service';
import { LifeDimensionGoals } from './life-dimension-goals';

const meditation: LifeGoal = {
  id: 17, dimensionId: 4, title: 'Meditation', type: 'Habit', frequency: 'Daily', description: 'Sit for 10 minutes.',
  createdAt: '2026-12-22T00:00:00Z', updatedAt: '2026-12-22T00:00:00Z',
};
const walk: LifeGoal = { ...meditation, id: 25, title: 'Walk with family', type: 'Routine', frequency: 'Weekly' };

describe('LifeDimensionGoals', () => {
  const api = {
    listLifeGoals: vi.fn(), createLifeGoal: vi.fn(), updateLifeGoal: vi.fn(),
    deleteLifeGoal: vi.fn(), reorderLifeGoals: vi.fn(),
  };
  let fixture: ComponentFixture<LifeDimensionGoals>;
  let page: HTMLElement;

  beforeEach(() => {
    vi.resetAllMocks();
    api.listLifeGoals.mockReturnValue(of({ goals: [meditation, walk] }));
    TestBed.configureTestingModule({
      imports: [LifeDimensionGoals],
      providers: [{ provide: LensApiService, useValue: api }],
    });
    fixture = TestBed.createComponent(LifeDimensionGoals);
    fixture.componentRef.setInput('dimensionId', 4);
    fixture.detectChanges();
    page = fixture.nativeElement;
  });

  function load(): HTMLDialogElement {
    fixture.componentInstance.loadIfNeeded();
    fixture.detectChanges();
    const dialog = page.querySelector('dialog')!;
    Object.assign(dialog, {
      showModal: () => { dialog.open = true; },
      close: () => { dialog.open = false; },
    });
    return dialog;
  }

  function click(text: string, scope = page): void {
    const button = Array.from(scope.querySelectorAll('button')).find((candidate) => candidate.textContent.trim() === text);
    expect(button).toBeTruthy();
    button!.click();
    fixture.detectChanges();
  }

  it('loads goals for the selected dimension and saves custom goal fields with that ID', async () => {
    expect(api.listLifeGoals).not.toHaveBeenCalled();
    const dialog = load();
    fixture.componentInstance.loadIfNeeded();
    expect(api.listLifeGoals).toHaveBeenCalledExactlyOnceWith(4);
    const input = {
      title: 'Practice piano', type: 'Creative practice', frequency: 'Every other morning', description: 'Work on one piece.',
    };
    const created = { ...meditation, ...input, id: 29 };
    api.createLifeGoal.mockReturnValue(of({ goal: created }));
    click('Add goal');
    await fixture.whenStable();
    fixture.componentInstance.setField('type', 'Routine');
    fixture.detectChanges();
    expect(dialog.textContent).toContain('Suggested frequency for Routine: Weekly.');
    for (const [name, value] of Object.entries(input)) {
      const field = dialog.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    click('Add goal', dialog);
    expect(api.createLifeGoal).toHaveBeenCalledExactlyOnceWith(4, input, expect.any(String));
    expect(page.querySelector('.goal-list')?.textContent).toContain('Every other morning');

    const updated = { ...created, title: 'Learn piano' };
    api.updateLifeGoal.mockReturnValue(of({ goal: updated }));
    page.querySelector<HTMLButtonElement>('[aria-label="Edit Practice piano"]')!.click();
    fixture.detectChanges();
    fixture.componentInstance.setField('title', updated.title);
    fixture.detectChanges();
    click('Save changes', dialog);
    expect(api.updateLifeGoal).toHaveBeenCalledExactlyOnceWith(4, 29, { ...input, title: updated.title });
    expect(page.querySelector('[aria-label="Edit Learn piano"]')).toBeTruthy();
  });

  it('reorders goals by ID and only deletes a goal after confirmation', () => {
    const dialog = load();
    api.reorderLifeGoals.mockReturnValue(of({ goals: [walk, meditation] }));
    click('Reorder goals');
    page.querySelector<HTMLButtonElement>('[aria-label="Move Walk with family up"]')!.click();
    fixture.detectChanges();
    click('Save order');
    expect(api.reorderLifeGoals).toHaveBeenCalledExactlyOnceWith(4, [25, 17]);
    expect(page.querySelector('.goal-row h4')?.textContent).toBe(walk.title);

    api.deleteLifeGoal.mockReturnValue(of(undefined));
    page.querySelector<HTMLButtonElement>('[aria-label="Edit Meditation"]')!.click();
    fixture.detectChanges();
    click('Delete goal', dialog);
    click('Cancel', dialog);
    expect(api.deleteLifeGoal).not.toHaveBeenCalled();
    click('Delete goal', dialog);
    click('Delete goal', dialog);
    expect(api.deleteLifeGoal).toHaveBeenCalledExactlyOnceWith(4, 17);
    expect(page.querySelector('[aria-label="Edit Meditation"]')).toBeNull();
    expect(page.querySelector('[aria-label="Edit Walk with family"]')).toBeTruthy();
  });
});
