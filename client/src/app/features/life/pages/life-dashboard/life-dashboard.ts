import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize, forkJoin, timeout } from 'rxjs';
import {
  LensApiService, type LifeActivity, type LifeCheckIn, type LifeCheckInInput, type LifeDimension, type SourceAccount,
} from '../../../../core/services/lens-api.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import { LifeTabs } from '../../components/life-tabs/life-tabs';
import { getStatementSourceUrl } from '../../../sources/source-video';

const prompts = [
  'Where am I in life right now?',
  'What matters to me?',
  'What am I neglecting?',
  'What can I realistically improve?',
  'What have I never experienced?',
  'Am I applying what I am learning?',
  'Am I enjoying the life I am building?',
  'How have I changed over time?',
];
type DraftRating = { current: number | null; desired: number | null };

@Component({
  selector: 'app-life-dashboard',
  imports: [DatePipe, DecimalPipe, FormsModule, RouterLink, LensButton, LifeTabs],
  templateUrl: './life-dashboard.html',
  styleUrl: './life-dashboard.css',
})
export class LifeDashboard implements OnInit {
  private readonly api = inject(LensApiService);
  private readonly destroy = inject(DestroyRef);
  private requestId = '';
  private activityRequest = 0;

  readonly prompts = prompts;
  readonly values = Array.from({ length: 11 }, (_, value) => value);
  readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  readonly dimensions = signal<LifeDimension[]>([]);
  readonly sources = signal<SourceAccount[]>([]);
  readonly checkIns = signal<LifeCheckIn[]>([]);
  readonly selected = signal<LifeCheckIn | null>(null);
  readonly activities = signal<LifeActivity[]>([]);
  readonly activityState = signal<'loading' | 'ready' | 'error'>('ready');
  readonly drafting = signal(false);
  readonly answers = signal<string[]>([]);
  readonly ratings = signal<Partial<Record<number, DraftRating>>>({});
  readonly sourceKeys = signal<string[]>([]);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly getStatementSourceUrl = getStatementSourceUrl;

  readonly completeRatings = computed(() => this.dimensions().flatMap(({ id }) => {
    const rating = this.ratings()[id];
    return rating && rating.current !== null && rating.desired !== null
      ? [{ dimensionId: id, current: rating.current, desired: rating.desired }] : [];
  }));
  readonly hasPartialRating = computed(() => Object.values(this.ratings()).some((rating) =>
    rating && (rating.current === null) !== (rating.desired === null),
  ));

  readonly report = computed(() => {
    const checkIn = this.selected();
    if (!checkIn) return null;
    const ratings = checkIn.ratings;
    const previous = this.checkIns().find((item) => item.id < checkIn.id);
    const previousScores = new Map(previous?.ratings.map(({ dimensionId, current }) => [dimensionId, current]));
    const points = ratings.map((rating, index) => {
      const angle = index * 2 * Math.PI / ratings.length - Math.PI / 2;
      const at = (score: number) => ({
        x: 250 + Math.cos(angle) * score * 16,
        y: 250 + Math.sin(angle) * score * 16,
      });
      const then = previousScores.get(rating.dimensionId);
      return {
        ...rating, number: index + 1, edge: at(10), label: at(11.4), currentPoint: at(rating.current),
        desiredPoint: at(rating.desired), grid: [2, 4, 6, 8, 10].map(at),
        change: then === undefined ? null : rating.current - then,
      };
    });
    const coordinates = (points: Array<{ x: number; y: number }>) => points.map(({ x, y }) => `${x},${y}`).join(' ');
    return {
      points,
      grid: [0, 1, 2, 3, 4].map((index) => coordinates(points.map((point) => point.grid[index]))),
      current: coordinates(points.map(({ currentPoint }) => currentPoint)),
      desired: coordinates(points.map(({ desiredPoint }) => desiredPoint)),
      currentAverage: ratings.reduce((sum, rating) => sum + rating.current, 0) / ratings.length,
      desiredAverage: ratings.reduce((sum, rating) => sum + rating.desired, 0) / ratings.length,
      gaps: [...ratings].map((rating) => ({ ...rating, gap: rating.desired - rating.current }))
        .filter(({ gap }) => gap > 0).sort((a, b) => b.gap - a.gap).slice(0, 3),
    };
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.state.set('loading');
    forkJoin({
      dimensions: this.api.listLifeDimensions(), history: this.api.listLifeCheckIns(), library: this.api.listSources(),
    }).pipe(timeout(10_000), takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ dimensions, history, library }) => {
        this.dimensions.set(dimensions.dimensions);
        this.sources.set(library.sources);
        this.checkIns.set(history.checkIns);
        if (history.checkIns[0]) this.selectCheckIn(history.checkIns[0]);
        this.state.set('ready');
      },
      error: () => this.state.set('error'),
    });
  }

  selectCheckIn(checkIn: LifeCheckIn): void {
    this.selected.set(checkIn);
    this.activities.set([]);
    this.activityState.set('loading');
    const request = ++this.activityRequest;
    this.api.getLifeActivities(checkIn.id).pipe(timeout(10_000), takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ activities }) => {
        if (request !== this.activityRequest) return;
        this.activities.set(activities);
        this.activityState.set('ready');
      },
      error: () => { if (request === this.activityRequest) this.activityState.set('error'); },
    });
  }

  startCheckIn(): void {
    const latest = this.checkIns()[0];
    this.answers.set(prompts.map(() => ''));
    this.ratings.set(Object.fromEntries((latest?.ratings ?? [])
      .filter(({ dimensionId }) => this.dimensions().some(({ id }) => id === dimensionId))
      .map(({ dimensionId, current, desired }) => [dimensionId, { current, desired }])));
    this.sourceKeys.set((latest?.sourceKeys ?? this.sources().map(({ sourceKey }) => sourceKey))
      .filter((key) => this.sources().some(({ sourceKey }) => sourceKey === key)).slice(0, 20));
    this.requestId = crypto.randomUUID();
    this.error.set('');
    this.drafting.set(true);
  }

  setAnswer(index: number, answer: string): void {
    this.answers.update((answers) => answers.map((value, i) => i === index ? answer : value));
  }

  setRating(id: number, field: keyof DraftRating, value: number | null): void {
    this.ratings.update((ratings) => ({
      ...ratings, [id]: { ...(ratings[id] ?? { current: null, desired: null }), [field]: value },
    }));
  }

  toggleSource(key: string, checked: boolean): void {
    this.sourceKeys.update((keys) => checked ? [...keys, key] : keys.filter((item) => item !== key));
  }

  save(): void {
    if (this.saving() || this.hasPartialRating() || !this.completeRatings().length || !this.answers().some((answer) => answer.trim())) return;
    const input: LifeCheckInInput = {
      answers: this.answers(), ratings: this.completeRatings(), sourceKeys: this.sourceKeys(),
    };
    this.saving.set(true);
    this.error.set('');
    this.api.saveLifeCheckIn(input, this.requestId).pipe(
      timeout(10_000), takeUntilDestroyed(this.destroy), finalize(() => this.saving.set(false)),
    ).subscribe({
      next: ({ checkIn }) => {
        this.checkIns.update((history) => [checkIn, ...history.filter(({ id }) => id !== checkIn.id)]);
        this.selectCheckIn(checkIn);
        this.drafting.set(false);
      },
      error: (error) => {
        if (error.status === 409 && Array.isArray(error.error?.dimensions)) {
          const dimensions: LifeDimension[] = error.error.dimensions;
          this.dimensions.set(dimensions);
          this.ratings.update((ratings) => Object.fromEntries(dimensions.filter(({ id }) => ratings[id]).map(({ id }) => [id, ratings[id]])));
        }
        this.error.set(error.error?.message ?? 'Could not save your check-in. Try again.');
      },
    });
  }
}
