import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { LensApiService, type CompareAnswer } from '../../../core/services/lens-api.service';
import { ComparePage } from './compare-page';

it('sends only checked sources and shows their attributed context', async () => {
  const passage = {
    id: 'abc:3:1', text: 'Follow the recommended range for an electric car battery.',
    url: 'https://www.youtube.com/watch?v=abc', title: 'Charging', versionId: 3,
    startSeconds: 12, endSeconds: 23, sourceKeys: ['workshop'],
  };
  const question = 'How should I charge an electric car?';
  const answer: CompareAnswer = {
    question, highlights: [passage], sources: [
      { sourceKey: 'workshop', name: 'Workshop', hasApprovedTranscript: true, passages: [passage] },
      { sourceKey: 'owner', name: 'Owner', hasApprovedTranscript: false, passages: [] },
    ],
  };
  const api = {
    listSourceCategories: () => of({ categories: [] }),
    listSources: () => of({ sources: [
      { sourceKey: 'workshop', displayName: 'Workshop' },
      { sourceKey: 'owner', displayName: 'Owner' },
      { sourceKey: 'other', displayName: 'Other source' },
    ] }),
    compareSources: vi.fn().mockReturnValue(of(answer)),
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: LensApiService, useValue: api }] });
  const fixture = TestBed.createComponent(ComparePage);
  fixture.detectChanges();
  await fixture.whenStable();
  const page: HTMLElement = fixture.nativeElement;
  expect(page.querySelector('summary')?.textContent).toContain('All sources (3)');

  const toggles = page.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  toggles[2].checked = false;
  toggles[2].dispatchEvent(new Event('change'));
  const input = page.querySelector('textarea')!;
  input.value = question;
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  page.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  fixture.detectChanges();

  expect(api.compareSources).toHaveBeenCalledExactlyOnceWith(question, ['workshop', 'owner']);
  expect(page.querySelector('.answer-panel blockquote')?.textContent).toContain(passage.text);
  expect(page.querySelector('.answer-panel .attribution')?.textContent).toContain('Workshop');
  expect(page.querySelector('.citation')?.getAttribute('href')).toContain('&t=12s');
  expect(page.querySelector('.context-list')?.textContent).toContain('No approved transcripts available.');
  expect(page.querySelector('.context-list')?.textContent).not.toContain('Other source');
});
