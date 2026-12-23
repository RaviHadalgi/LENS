import { ChangeDetectorRef, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, distinctUntilChanged, map, of, Subject, switchMap, takeUntil, timeout } from 'rxjs';
import { CompareResult } from '../../../compare/components/compare-result/compare-result';
import { formatStatementTimestamp, getStatementSourceUrl, getVideoTitle } from '../../../sources/source-video';

import {
  AskInput,
} from '../../components/ask-input/ask-input';

import {
  SourcePerspectiveCard,
} from '../../components/source-perspective-card/source-perspective-card';

import { SuggestionCard } from '../../components/suggestion-card/suggestion-card';
import { AskModelPicker } from '../../components/ask-model-picker/ask-model-picker';
import { LensBadge } from '../../../../shared/components/lens-badge/lens-badge';
import { ConversationStateService } from '../../../../core/services/conversation-state.service';
import {
  LensApiService,
  type AskSuggestion,
  type ConversationTurn,
  type SourceCategory,
} from '../../../../core/services/lens-api.service';

@Component({
  selector: 'app-ask-page',
  imports: [
    AskInput,
    SourcePerspectiveCard,
    SuggestionCard,
    LensBadge,
    RouterLink,
    CompareResult,
    AskModelPicker,
  ],
  templateUrl: './ask-page.html',
  styleUrl: './ask-page.css',
})
export class AskPage implements OnInit {
  private readonly conversationState = inject(ConversationStateService);
  private readonly api = inject(LensApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly suggestionRequests = new Subject<void>();
  private readonly stopRequests = new Subject<void>();

  protected readonly formatStatementTimestamp = formatStatementTimestamp;
  protected readonly getStatementSourceUrl = getStatementSourceUrl;
  protected readonly getVideoTitle = getVideoTitle;

  question = '';
  turns: ConversationTurn[] = [];
  activeConversationId: string | null = null;
  loadingConversation = false;
  savingConversation = false;
  conversationError = '';

  readonly suggestions = signal<AskSuggestion[]>([]);
  readonly suggestionState = signal<'loading' | 'ready' | 'error'>('loading');
  readonly categories = signal<SourceCategory[]>([]);
  readonly categoryIds = signal<number[]>([]);
  readonly selectedCategories = computed(() => this.categories().filter(({ id }) => this.categoryIds().includes(id)));
  readonly categoryError = signal(false);

  get hasConversation(): boolean {
    return this.turns.length > 0;
  }

  ngOnInit(): void {
    this.loadCategories();
    this.suggestionRequests.pipe(
      switchMap(() => this.api.listAskSuggestions().pipe(
        timeout(10_000),
        catchError(() => of(null)),
      )),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((result) => {
      this.suggestions.set(result?.suggestions ?? []);
      this.suggestionState.set(result ? 'ready' : 'error');
    });

    this.conversationState.activeConversation$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((conversation) => {
        this.activeConversationId = conversation?.id ?? null;
        this.turns = conversation?.turns ?? [];

        const lastTurn = conversation?.turns.at(-1);
        if (lastTurn) {
          const answer = lastTurn.answer;
          this.categoryIds.set('comparison' in answer ? answer.categories.map(({ id }) => id) : []);
        } else {
          this.stopAsk();
          this.question = '';
          this.categoryIds.set([]);
          this.conversationError = '';
          this.loadingConversation = false;
          this.savingConversation = false;
        }
        this.changeDetector.markForCheck();
      });

    this.route.queryParamMap
      .pipe(
        map((params) => params.get('chat')),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((conversationId) => {
        this.loadConversationFromRoute(conversationId);
      });
  }

  loadCategories(): void {
    this.categoryError.set(false);
    this.api.listSourceCategories().pipe(timeout(10_000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ categories }) => {
        this.categories.set(categories);
        this.categoryIds.update((ids) => ids.filter((id) => categories.some((category) => category.id === id)));
      },
      error: () => this.categoryError.set(true),
    });
  }

  toggleCategory(id: number, checked: boolean): void {
    this.categoryIds.update((ids) => checked ? [...new Set([...ids, id])] : ids.filter((item) => item !== id));
  }

  ask(): void {
    const cleaned = this.question.trim();

    if (!cleaned || this.savingConversation) {
      return;
    }

    const previousConversationId = this.activeConversationId;
    const categoryIds = this.categoryIds();
    this.savingConversation = true;
    this.conversationError = '';
    this.changeDetector.markForCheck();

    this.conversationState.saveTurn({
      conversationId: previousConversationId,
      question: cleaned,
      mode: 'all',
      categoryIds,
    }).pipe(takeUntil(this.stopRequests), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ conversation }) => {
        if (this.question.trim() === cleaned) this.question = '';
        this.savingConversation = false;
        this.changeDetector.markForCheck();

        if (
          !previousConversationId &&
          this.conversationState.activeConversation?.id === conversation.id
        ) {
          void this.router.navigate(['/ask'], {
            queryParams: { chat: conversation.id },
            replaceUrl: true,
          });
        }
      },
      error: (error) => {
        console.error('Failed to save conversation:', error);
        this.savingConversation = false;
        this.conversationError =
          error?.error?.message ?? 'LENS could not save this conversation. Please try again.';
        this.changeDetector.markForCheck();
        if (error.status === 409) this.loadCategories();
      },
    });
  }

  stopAsk(): void {
    if (!this.savingConversation) return;
    this.stopRequests.next();
    this.savingConversation = false;
    this.changeDetector.markForCheck();
  }

  useSuggestion(suggestion: string): void {
    this.question = suggestion;
  }

  loadSuggestions(): void {
    this.suggestionState.set('loading');
    this.suggestionRequests.next();
  }

  private loadConversationFromRoute(conversationId: string | null): void {
    this.conversationError = '';

    if (!conversationId) {
      this.loadingConversation = false;
      this.conversationState.startNewChat();
      this.loadSuggestions();
      return;
    }

    if (this.conversationState.activeConversation?.id === conversationId) {
      this.loadingConversation = false;
      return;
    }

    this.stopAsk();
    this.loadingConversation = true;
    this.conversationState.loadConversation(conversationId).subscribe({
      next: () => {
        this.loadingConversation = false;
        this.changeDetector.markForCheck();
      },
      error: (error) => {
        console.error('Failed to load conversation:', error);
        this.loadingConversation = false;
        this.conversationError =
          error?.status === 404
            ? 'This conversation is no longer available.'
            : 'LENS could not load this conversation.';
        this.conversationState.startNewChat();
        this.loadSuggestions();
      },
    });
  }
}
