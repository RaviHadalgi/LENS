import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LensApiService, type LifeCheckIn } from '../../../../core/services/lens-api.service';
import { LifeDashboard } from './life-dashboard';

const dimension = {
  id: 4, name: 'Learning', color: '#428ac9', description: '',
  createdAt: '2026-12-21T08:00:00Z', updatedAt: '2026-12-21T08:00:00Z',
};
const checkIn: LifeCheckIn = {
  id: 2, createdAt: '2026-12-22T09:00:00Z',
  answers: ['', '', '', 'Practice for 15 minutes after work.', '', '', '', ''],
  ratings: [{ dimensionId: dimension.id, name: dimension.name, current: 0, desired: 7 }],
  sourceKeys: [],
};

describe('LifeDashboard', () => {
  const api = {
    listLifeDimensions: vi.fn(), listLifeCheckIns: vi.fn(), listSources: vi.fn(),
    saveLifeCheckIn: vi.fn(), getLifeActivities: vi.fn(),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    api.listLifeDimensions.mockReturnValue(of({ dimensions: [dimension] }));
    api.listLifeCheckIns.mockReturnValue(of({ checkIns: [] }));
    api.listSources.mockReturnValue(of({ sources: [] }));
    api.getLifeActivities.mockReturnValue(of({ activities: [] }));
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: LensApiService, useValue: api }] });
  });

  it('creates a dashboard only after saving a reflection with complete ratings, including zero', async () => {
    api.saveLifeCheckIn.mockReturnValue(of({ checkIn }));
    const fixture = TestBed.createComponent(LifeDashboard);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('.radar')).toBeNull();
    fixture.componentInstance.startCheckIn();
    fixture.detectChanges();
    await fixture.whenStable();
    const [current, desired] = page.querySelectorAll<HTMLSelectElement>('.rating-fields select');
    expect(page.querySelectorAll('textarea')).toHaveLength(8);
    expect(current.selectedOptions[0].textContent).toBe('Unrated');
    const updateRating = (select: HTMLSelectElement, value: string) => {
      select.selectedIndex = [...select.options].findIndex((option) => option.textContent === value);
      select.dispatchEvent(new Event('change'));
    };
    updateRating(current, '0');
    fixture.componentInstance.setAnswer(3, checkIn.answers[3]);
    fixture.componentInstance.save();
    expect(api.saveLifeCheckIn).not.toHaveBeenCalled();
    updateRating(desired, '7');
    fixture.componentInstance.save();
    fixture.detectChanges();
    expect(api.saveLifeCheckIn).toHaveBeenCalledWith({
      answers: checkIn.answers, ratings: [{ dimensionId: dimension.id, current: 0, desired: 7 }], sourceKeys: [],
    }, expect.any(String));
    expect(api.getLifeActivities).toHaveBeenCalledWith(2);
    expect(page.querySelector('.gap-chip')?.textContent).toBe('7 pts');
    expect(page.querySelector('.next-step')?.textContent).toContain(checkIn.answers[3]);
  });

  it('compares ratings by ID and visibly carries ratings into a fresh reflection', async () => {
    const earlier: LifeCheckIn = {
      ...checkIn, id: 1, createdAt: '2026-12-21T09:00:00Z',
      ratings: [{ ...checkIn.ratings[0], name: 'Old name', current: 2 }],
    };
    api.listLifeCheckIns.mockReturnValue(of({ checkIns: [checkIn, earlier] }));
    const fixture = TestBed.createComponent(LifeDashboard);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('tbody tr td:last-child')?.textContent).toBe('-2');
    fixture.componentInstance.selectCheckIn(earlier);
    fixture.detectChanges();
    expect(page.querySelector('tbody th')?.textContent).toContain('Old name');
    fixture.componentInstance.startCheckIn();
    fixture.detectChanges();
    await fixture.whenStable();
    const [current, desired] = page.querySelectorAll<HTMLSelectElement>('.rating-fields select');
    expect(current.selectedOptions[0].textContent).toBe('0');
    expect(desired.selectedOptions[0].textContent).toBe('7');
    expect([...page.querySelectorAll('textarea')].every((answer) => answer.value === '')).toBe(true);
  });
});
