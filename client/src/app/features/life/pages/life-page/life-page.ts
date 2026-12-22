import { DatePipe } from '@angular/common';
import { afterNextRender, Component, computed, ElementRef, inject, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, map, merge, of, startWith, Subject, switchMap, timeout } from 'rxjs';

import {
  LensApiService,
  type QuizAnalysis,
  type QuizAnalysisTopic,
} from '../../../../core/services/lens-api.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import { LifeBalance } from '../../components/life-balance/life-balance';
import { LifeTabs } from '../../components/life-tabs/life-tabs';
import {
  formatStatementTimestamp,
  getStatementSourceUrl,
  getVideoThumbnail,
  getVideoTitle,
  hideBrokenThumbnail,
} from '../../../sources/source-video';

type LifeView =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; canRetry: boolean }
  | { kind: 'grid'; topics: QuizAnalysisTopic[] }
  | { kind: 'analysis'; analysis: QuizAnalysis };

@Component({
  selector: 'app-life-page',
  imports: [DatePipe, LensButton, LifeBalance, LifeTabs, RouterLink],
  templateUrl: './life-page.html',
  styleUrl: './life-page.css',
})
export class LifePage {
  private readonly api = inject(LensApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly refresh = new Subject<void>();
  private readonly heading = viewChild<ElementRef<HTMLHeadingElement>>('heading');

  readonly getVideoThumbnail = getVideoThumbnail;
  readonly getVideoTitle = getVideoTitle;
  readonly hideBrokenThumbnail = hideBrokenThumbnail;
  readonly getStatementSourceUrl = getStatementSourceUrl;
  readonly formatStatementTimestamp = formatStatementTimestamp;
  readonly isTopicPage = this.route.snapshot.paramMap.has('videoId');
  readonly view = toSignal(
    merge(this.route.paramMap, this.refresh.pipe(map(() => this.route.snapshot.paramMap))).pipe(
      switchMap((params) => {
        const sourceKey = params.get('sourceKey');
        const videoId = params.get('videoId');
        const request = sourceKey && videoId
          ? this.api.getQuizAnalysis(sourceKey, videoId).pipe(
              map((analysis): LifeView => ({ kind: 'analysis', analysis })),
            )
          : this.api.listQuizAnalyses().pipe(
              map(({ topics }): LifeView => ({ kind: 'grid', topics })),
            );

        return request.pipe(
          timeout(10_000),
          startWith({ kind: 'loading' } as const),
          catchError((error) =>
            of<LifeView>({
              kind: 'error',
              message: error?.status === 404
                ? 'This topic no longer has saved quiz results.'
                : 'Could not load your quiz results.',
              canRetry: error?.status !== 404,
            }),
          ),
        );
      }),
    ),
    { initialValue: { kind: 'loading' } as const },
  );

  readonly versionStats = computed(() => {
    const view = this.view();
    if (view.kind !== 'analysis') return null;
    const { topic, attempts } = view.analysis;
    const sameVersion = attempts.filter((attempt) => attempt.versionId === topic.versionId);
    const earliest = sameVersion.at(-1);
    return {
      count: sameVersion.length,
      best: sameVersion.reduce((best, attempt) => Math.max(best, attempt.percentage), 0),
      change: sameVersion.length > 1 && earliest ? topic.latestPercentage - earliest.percentage : null,
    };
  });

  constructor() {
    afterNextRender(() => this.heading()?.nativeElement.focus());
  }

  retry(): void {
    this.refresh.next();
  }
}
