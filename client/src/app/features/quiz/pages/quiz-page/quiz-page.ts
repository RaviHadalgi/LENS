import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, finalize, map, of, Subject, switchMap, timeout } from 'rxjs';

import {
  LensApiService,
  type QuizTopic,
  type SourceAccount,
  type SourceQuiz,
} from '../../../../core/services/lens-api.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import {
  formatStatementTimestamp,
  getStatementSourceUrl,
  getVideoTitle,
} from '../../../sources/source-video';

@Component({
  selector: 'app-quiz-page',
  imports: [RouterLink, LensButton],
  templateUrl: './quiz-page.html',
  styleUrl: './quiz-page.css',
})
export class QuizPage implements OnInit {
  private readonly api = inject(LensApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly result = viewChild<ElementRef<HTMLElement>>('result');
  private readonly topicRequests = new Subject<string>();
  private readonly quizRequests = new Subject<{ sourceKey: string; videoId: string } | null>();

  readonly sources = signal<SourceAccount[]>([]);
  readonly sourcesLoading = signal(false);
  readonly sourcesError = signal('');
  readonly sourceKey = signal('');
  readonly topicId = signal('');
  readonly topics = signal<QuizTopic[]>([]);
  readonly topicsLoading = signal(false);
  readonly topicsError = signal('');
  readonly quizLoading = signal(false);
  readonly quizError = signal('');
  readonly quiz = signal<SourceQuiz | null>(null);
  readonly answers = signal<Record<number, string>>({});
  readonly submitted = signal(false);

  readonly getVideoTitle = getVideoTitle;
  readonly formatStatementTimestamp = formatStatementTimestamp;
  readonly getStatementSourceUrl = getStatementSourceUrl;
  readonly answeredCount = computed(() => Object.keys(this.answers()).length);
  readonly correctCount = computed(() => {
    const answers = this.answers();
    return (
      this.quiz()?.questions.filter((question, index) => answers[index] === question.correctAnswer)
        .length ?? 0
    );
  });

  ngOnInit(): void {
    this.topicRequests
      .pipe(
        switchMap((sourceKey) =>
          sourceKey
            ? this.api.listQuizTopics(sourceKey).pipe(
                timeout(10_000),
                map(({ topics }) => ({ topics, error: '' })),
                catchError((error) =>
                  of({
                    topics: [],
                    error: error?.error?.message ?? 'Could not load topics. Try again.',
                  }),
                ),
              )
            : of({ topics: [], error: '' }),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ topics, error }) => {
        this.topics.set(topics);
        this.topicsError.set(error);
        this.topicsLoading.set(false);
      });

    this.quizRequests
      .pipe(
        switchMap((selection) =>
          selection
            ? this.api.getSourceQuiz(selection.sourceKey, selection.videoId).pipe(
                timeout(10_000),
                map((quiz) => ({ quiz, error: '' })),
                catchError((error) =>
                  of({
                    quiz: null,
                    error: error?.error?.message ?? 'Could not load this quiz. Try again.',
                  }),
                ),
              )
            : of({ quiz: null, error: '' }),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ quiz, error }) => {
        this.quiz.set(quiz);
        this.quizError.set(error);
        this.quizLoading.set(false);
      });

    this.loadSources();
  }

  loadSources(): void {
    if (this.sourcesLoading()) return;
    this.sourcesLoading.set(true);
    this.sourcesError.set('');
    this.api
      .listSources()
      .pipe(
        timeout(10_000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.sourcesLoading.set(false)),
      )
      .subscribe({
        next: ({ sources }) => this.sources.set(sources),
        error: () => this.sourcesError.set('Could not load your saved sources.'),
      });
  }

  sourceName(source: SourceAccount): string {
    return (
      source.displayName || source.handle?.replace(/^@/, '') || source.externalId || source.url
    );
  }

  selectSource(sourceKey: string): void {
    this.sourceKey.set(sourceKey);
    this.selectTopic('');
    this.topics.set([]);
    this.topicsError.set('');
    this.topicsLoading.set(Boolean(sourceKey));
    this.topicRequests.next(sourceKey);
  }

  selectTopic(videoId: string): void {
    this.topicId.set(videoId);
    this.resetAnswers();
    this.quizRequests.next(null);
  }

  startQuiz(): void {
    const sourceKey = this.sourceKey();
    const videoId = this.topicId();
    if (!sourceKey || !videoId || this.quizLoading()) return;
    this.resetAnswers();
    this.quiz.set(null);
    this.quizError.set('');
    this.quizLoading.set(true);
    this.quizRequests.next({ sourceKey, videoId });
  }

  selectAnswer(index: number, option: string): void {
    if (!this.submitted()) {
      this.answers.update((answers) => ({ ...answers, [index]: option }));
    }
  }

  submitQuiz(): void {
    const quiz = this.quiz();
    if (!quiz || this.answeredCount() !== quiz.questions.length || this.submitted()) return;
    this.submitted.set(true);
    afterNextRender(() => this.result()?.nativeElement.focus(), { injector: this.injector });
  }

  private resetAnswers(): void {
    this.answers.set({});
    this.submitted.set(false);
  }
}
