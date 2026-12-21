import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LensApiService,
  type QuizTopic,
  type SourceQuiz,
} from '../../../../core/services/lens-api.service';
import { QuizPage } from './quiz-page';

const topic: QuizTopic = {
  videoId: 'battery',
  title: 'Battery care',
  publishedAt: null,
};

const quiz: SourceQuiz = {
  sourceKey: 'cars',
  topic,
  versionId: 4,
  url: 'https://www.youtube.com/watch?v=battery',
  questions: [
    {
      prompt: 'Which takeaway does the source pair with “Inspect the battery terminals.”?',
      options: [
        'Corrosion can increase electrical resistance.',
        'A multimeter can measure resting voltage.',
        'The alternator charges the battery while the engine runs.',
      ],
      correctAnswer: 'Corrosion can increase electrical resistance.',
      evidence: {
        text: 'Corrosion can increase electrical resistance.',
        startSeconds: 17,
        endSeconds: 20,
      },
    },
    {
      prompt: 'Which takeaway does the source pair with “Check battery voltage before starting.”?',
      options: [
        'Corrosion can increase electrical resistance.',
        'A multimeter can measure resting voltage.',
        'The alternator charges the battery while the engine runs.',
      ],
      correctAnswer: 'A multimeter can measure resting voltage.',
      evidence: {
        text: 'A multimeter can measure resting voltage.',
        startSeconds: null,
        endSeconds: null,
      },
    },
  ],
};

describe('QuizPage', () => {
  let fixture: ComponentFixture<QuizPage>;
  let root: HTMLElement;
  const api = { listSources: vi.fn(), listQuizTopics: vi.fn(), getSourceQuiz: vi.fn() };

  function choose(id: string, value: string): void {
    const control = root.querySelector<HTMLSelectElement>(`#${id}`)!;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  function clickButton(text: string): void {
    const button = Array.from(root.querySelectorAll('button')).find(
      (item) => item.textContent.trim() === text,
    );
    expect(button).toBeDefined();
    button!.click();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    vi.resetAllMocks();
    api.listSources.mockReturnValue(
      of({
        sources: [
          { sourceKey: 'cars', displayName: 'Car workshop' },
          { sourceKey: 'other', displayName: 'Another source' },
        ],
      }),
    );
    await TestBed.configureTestingModule({
      imports: [QuizPage],
      providers: [
        provideRouter([{ path: 'quiz', component: QuizPage }]),
        { provide: LensApiService, useValue: api },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(QuizPage);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  });

  it('loads the chosen source and topic, scores the answers, and reveals cited excerpts after submission', () => {
    api.listQuizTopics.mockReturnValue(of({ topics: [topic] }));
    api.getSourceQuiz.mockReturnValue(of(quiz));
    choose('quiz-source', 'cars');
    expect(api.listQuizTopics).toHaveBeenCalledWith('cars');
    choose('quiz-topic', 'battery');
    clickButton('Start quiz');

    expect(api.getSourceQuiz).toHaveBeenCalledWith('cars', 'battery');
    expect(root.querySelectorAll('fieldset')).toHaveLength(2);
    expect(root.querySelector('.quiz-option span')?.textContent).toBe(quiz.questions[0].options[0]);
    expect(root.querySelector('.answer-evidence')).toBeNull();
    clickButton('Check answers');
    expect(root.querySelector('.quiz-result')).toBeNull();

    const questions = root.querySelectorAll<HTMLFieldSetElement>('fieldset');
    questions[0].querySelector('input')!.click();
    questions[1].querySelector('input')!.click();
    fixture.detectChanges();
    clickButton('Check answers');
    expect(root.querySelector('.quiz-result')?.textContent).toContain('1 of 2 correct');
    expect(root.querySelectorAll('.answer-evidence')).toHaveLength(2);
    expect(root.querySelector('.answer-evidence blockquote')?.textContent).toBe(
      quiz.questions[0].evidence.text,
    );
    expect(root.querySelector('.answer-evidence a')?.getAttribute('href')).toContain('&t=17s');
    expect(questions[0].disabled).toBe(true);

    clickButton('Retake quiz');
    expect(root.querySelector('.quiz-result')).toBeNull();
    expect(root.querySelector('.answered-count')?.textContent).toContain('0 / 2 answered');
  });

  it('clears topics and a late quiz when the selected source changes', () => {
    const pending = new Subject<SourceQuiz>();
    api.listQuizTopics
      .mockReturnValueOnce(of({ topics: [topic] }))
      .mockReturnValueOnce(of({ topics: [] }));
    api.getSourceQuiz.mockReturnValue(pending);
    choose('quiz-source', 'cars');
    choose('quiz-topic', 'battery');
    clickButton('Start quiz');
    choose('quiz-source', 'other');

    pending.next(quiz);
    fixture.detectChanges();
    expect(root.querySelector('#quiz-title')).toBeNull();
    expect(root.textContent).toContain('This source has no approved transcript yet.');
    expect(root.querySelector<HTMLSelectElement>('#quiz-topic')?.disabled).toBe(true);
  });

  it('preselects the source and processed video from a quiz link', async () => {
    api.listQuizTopics.mockReturnValue(of({ topics: [topic] }));
    api.getSourceQuiz.mockReturnValue(of(quiz));
    const harness = await RouterTestingHarness.create('/quiz?source=cars&topic=battery');
    const page = harness.routeNativeElement!;

    expect(page.querySelector<HTMLSelectElement>('#quiz-source')?.value).toBe('cars');
    expect(page.querySelector<HTMLSelectElement>('#quiz-topic')?.value).toBe('battery');
    expect(api.getSourceQuiz).not.toHaveBeenCalled();
    page.querySelector<HTMLButtonElement>('.quiz-setup button')!.click();
    harness.detectChanges();
    expect(api.getSourceQuiz).toHaveBeenCalledWith('cars', 'battery');
    expect(page.querySelector('#quiz-title')?.textContent).toBe('Battery care');

    await harness.navigateByUrl('/quiz?source=cars&topic=skipped', QuizPage);
    expect(page.querySelector<HTMLSelectElement>('#quiz-topic')?.value).toBe('');
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('no longer available');
    expect(page.querySelector<HTMLButtonElement>('.quiz-setup button')?.disabled).toBe(true);
    expect(api.getSourceQuiz).toHaveBeenCalledTimes(1);
  });

  it('shows a source-specific explanation when a transcript is too short', () => {
    api.listQuizTopics.mockReturnValue(of({ topics: [topic] }));
    const message =
      'This transcript needs more distinct passages to make a quiz. Choose another topic.';
    api.getSourceQuiz.mockReturnValue(throwError(() => ({ error: { message } })));
    choose('quiz-source', 'cars');
    choose('quiz-topic', 'battery');
    clickButton('Start quiz');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(root.querySelector('.quiz-attempt')).toBeNull();
  });
});
