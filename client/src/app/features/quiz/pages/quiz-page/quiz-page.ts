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
import { ActivatedRoute, type ParamMap, RouterLink } from '@angular/router';
import { catchError, finalize, map, of, Subject, switchMap, timeout } from 'rxjs';

import {
  LensApiService,
  type QuizAttempt,
  type QuizResult,
  type QuizTopic,
  type SourceAccount,
} from '../../../../core/services/lens-api.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import {
  formatStatementTimestamp,
  getStatementSourceUrl,
  getVideoTitle,
} from '../../../sources/source-video';
import { QuizTabs } from '../../components/quiz-tabs/quiz-tabs';

@Component({
  selector: 'app-quiz-page',
  imports: [RouterLink, LensButton, QuizTabs],
  templateUrl: './quiz-page.html',
  styleUrl: './quiz-page.css',
})
export class QuizPage implements OnInit {
  private readonly api = inject(LensApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly result = viewChild<ElementRef<HTMLElement>>('result');
  private readonly topicRequests = new Subject<{ sourceKey: string; preferredTopic: string }>();
  private readonly quizRequests = new Subject<{ sourceKey: string; videoId: string } | null>();
  private preferredTopic = '';

  readonly sources = signal<SourceAccount[]>([]);
  readonly sourcesLoading = signal(false);
  readonly sourcesError = signal('');
  readonly sourceKey = signal('');
  readonly topicId = signal('');
  readonly topics = signal<QuizTopic[]>([]);
  readonly topicsLoading = signal(false);
  readonly topicsError = signal('');
  readonly linkError = signal('');
  readonly quizLoading = signal(false);
  readonly quizError = signal('');
  readonly quiz = signal<QuizAttempt | null>(null);
  readonly answers = signal<Record<number, number>>({});
  readonly completion = signal<QuizResult | null>(null);
  readonly savingScore = signal(false);
  readonly scoreError = signal<{ message: string; restart: boolean } | null>(null);

  readonly getVideoTitle = getVideoTitle;
  readonly formatStatementTimestamp = formatStatementTimestamp;
  readonly getStatementSourceUrl = getStatementSourceUrl;
  readonly answeredCount = computed(() => Object.keys(this.answers()).length);

  ngOnInit(): void {
    this.topicRequests
      .pipe(
        switchMap(({ sourceKey, preferredTopic }) =>
          sourceKey
            ? this.api.listQuizTopics(sourceKey).pipe(
                timeout(10_000),
                map(({ topics }) => ({ topics, error: '', preferredTopic })),
                catchError((error) =>
                  of({
                    topics: [],
                    error: error?.error?.message ?? 'Could not load topics. Try again.',
                    preferredTopic,
                  }),
                ),
              )
            : of({ topics: [], error: '', preferredTopic }),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ topics, error, preferredTopic }) => {
        this.topics.set(topics);
        this.topicsError.set(error);
        this.topicsLoading.set(false);
        if (preferredTopic && !error) {
          if (topics.some((topic) => topic.videoId === preferredTopic)) {
            this.selectTopic(preferredTopic);
          } else {
            this.linkError.set(
              'This video is no longer available for a quiz. Choose another approved topic.',
            );
          }
        }
      });

    this.quizRequests
      .pipe(
        switchMap((selection) =>
          selection
            ? this.api.startQuizAttempt(selection.sourceKey, selection.videoId).pipe(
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

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      if (!this.sourcesLoading() && this.sources().length) {
        this.applyQuizLink(params);
      }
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
        next: ({ sources }) => {
          this.sources.set(sources);
          this.applyQuizLink(this.route.snapshot.queryParamMap);
        },
        error: () => this.sourcesError.set('Could not load your saved sources.'),
      });
  }

  sourceName(source: SourceAccount): string {
    return (
      source.displayName || source.handle?.replace(/^@/, '') || source.externalId || source.url
    );
  }

  selectSource(sourceKey: string, preferredTopic = ''): void {
    this.preferredTopic = preferredTopic;
    this.sourceKey.set(sourceKey);
    this.selectTopic('');
    this.topics.set([]);
    this.topicsError.set('');
    this.topicsLoading.set(Boolean(sourceKey));
    this.topicRequests.next({ sourceKey, preferredTopic });
  }

  retryTopics(): void {
    this.selectSource(this.sourceKey(), this.preferredTopic);
  }

  selectTopic(videoId: string): void {
    this.topicId.set(videoId);
    this.linkError.set('');
    this.resetAnswers();
    this.quizRequests.next(null);
  }

  startQuiz(): void {
    const sourceKey = this.sourceKey();
    const videoId = this.topicId();
    if (!sourceKey || !videoId || this.quizLoading() || this.savingScore()) return;
    this.resetAnswers();
    this.quiz.set(null);
    this.quizError.set('');
    this.quizLoading.set(true);
    this.quizRequests.next({ sourceKey, videoId });
  }

  selectAnswer(index: number, option: number): void {
    if (!this.completion() && !this.savingScore() && !this.scoreError()) {
      this.answers.update((answers) => ({ ...answers, [index]: option }));
    }
  }

  submitQuiz(): void {
    const quiz = this.quiz();
    if (
      !quiz ||
      this.answeredCount() !== quiz.questions.length ||
      this.completion() ||
      this.savingScore()
    )
      return;

    const selectedOptions = quiz.questions.map((_, index) => this.answers()[index]);
    this.savingScore.set(true);
    this.scoreError.set(null);
    this.api
      .completeQuizAttempt(quiz, selectedOptions)
      .pipe(
        timeout(10_000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.savingScore.set(false)),
      )
      .subscribe({
        next: (result) => {
          if (this.quiz() !== quiz) return;
          this.answers.set(
            Object.fromEntries(result.selectedOptions.map((option, index) => [index, option])),
          );
          this.completion.set(result);
          afterNextRender(() => this.result()?.nativeElement.focus(), { injector: this.injector });
        },
        error: (error) => {
          if (this.quiz() !== quiz) return;
          this.scoreError.set({
            message:
              error?.error?.message ?? 'Could not confirm that your score was saved. Try again.',
            restart: error?.status === 404,
          });
        },
      });
  }

  private applyQuizLink(params: ParamMap): void {
    const sourceKey = params.get('source') ?? '';
    if (sourceKey && !this.sources().some((source) => source.sourceKey === sourceKey)) {
      this.selectSource('');
      this.linkError.set('This saved source is no longer available.');
      return;
    }
    this.selectSource(sourceKey, sourceKey ? (params.get('topic') ?? '') : '');
  }

  private resetAnswers(): void {
    this.answers.set({});
    this.completion.set(null);
    this.scoreError.set(null);
  }
}
