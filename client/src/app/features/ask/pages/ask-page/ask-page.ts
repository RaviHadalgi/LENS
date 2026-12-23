import { ChangeDetectorRef, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, distinctUntilChanged, map, of, Subject, switchMap, timeout } from 'rxjs';
import { CompareResult } from '../../../compare/components/compare-result/compare-result';

import {
  AskInput,
  AnalysisMode,
} from '../../components/ask-input/ask-input';

import {
  SourcePerspectiveCard,
} from '../../components/source-perspective-card/source-perspective-card';

import { SuggestionCard } from '../../components/suggestion-card/suggestion-card';
import { LensBadge } from '../../../../shared/components/lens-badge/lens-badge';
import { ConversationStateService } from '../../../../core/services/conversation-state.service';
import {
  LensApiService,
  type AskSuggestion,
  type ConversationAnswer,
  type ConversationTurn,
  type SourceCategory,
} from '../../../../core/services/lens-api.service';

export type LensAnswer = ConversationAnswer;

@Component({
  selector: 'app-ask-page',
  imports: [
    AskInput,
    SourcePerspectiveCard,
    SuggestionCard,
    LensBadge,
    RouterLink,
    CompareResult,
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

  question = '';
  selectedMode: AnalysisMode = 'all';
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

  private readonly baseAnswer: LensAnswer = {
    summary:
      'Your saved sources connect grooming with personal presentation, self-maintenance and social perception, but they approach the subject from different perspectives.',
    sources: [
      {
        creator: 'Flourish with Laurin',
        perspective: 'Female / lived experience',
        context: 'Physical presentation → female perception',
        statement:
          'Grooming can be noticed as part of a man’s overall presentation and the effort he puts into himself.',
        timestamp: '14:32',
      },
      {
        creator: 'Rajneesh Kumar',
        perspective: 'Male development / counseling',
        context: 'Self-maintenance → discipline / self-respect',
        statement:
          'Personal maintenance can be viewed as part of maintaining standards and self-respect.',
        timestamp: '08:17',
      },
      {
        creator: 'Research-oriented source',
        perspective: 'Scientific / research-oriented',
        context: 'Appearance → social perception',
        statement:
          'Relevant research can help distinguish observable social-perception effects from broader interpretations.',
        timestamp: '03:12',
      },
    ],
    commonGround:
      'Personal maintenance is treated as meaningful beyond the physical act itself: it can relate to presentation, standards and how a person is perceived.',
    differences:
      'Laurin emphasizes how a man may be perceived by women. Rajneesh emphasizes the man’s internal standards and self-respect. Scientific material should be evaluated according to the evidence supporting the specific claim.',
    stats: {
      sources: 3,
      knowledgeItems: 7,
      repeatedFiltered: 12,
      newConnections: 2,
    },
  };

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
          this.selectedMode = lastTurn.mode;
          const answer = lastTurn.answer;
          this.categoryIds.set('comparison' in answer ? answer.categories.map(({ id }) => id) : []);
        } else {
          this.question = '';
          this.selectedMode = 'all';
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
    const categoryIds = this.selectedCategories().map(({ id }) => id);
    this.savingConversation = true;
    this.conversationError = '';

    this.conversationState.saveTurn({
      conversationId: previousConversationId,
      question: cleaned,
      mode: this.selectedMode,
      ...(categoryIds.length ? { categoryIds } : { answer: this.buildMockAnswer(cleaned, this.selectedMode) }),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ conversation }) => {
        this.question = '';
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

  setMode(mode: AnalysisMode): void {
    this.selectedMode = mode;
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

  private buildMockAnswer(
    query: string,
    mode: AnalysisMode,
  ): LensAnswer {
    const lower = query.toLowerCase();

    if (lower.includes('groom')) {
      return {
        ...this.baseAnswer,
        summary:
          mode === 'deep'
            ? 'Across the saved material, grooming appears in several connected contexts: physical presentation, hygiene, female perception, self-respect and social signaling. The sources overlap on self-maintenance but assign different meanings to it.'
            : mode === 'related'
              ? 'This connects with existing LENS knowledge around hygiene, appearance, self-maintenance, female perception and self-respect. Most of the basic grooming idea is already represented; the useful part is how different sources frame it.'
              : 'The current question is centered on grooming and how it may be perceived. The saved material contains perspectives that approach the topic differently.',
      };
    }

    return {
      ...this.baseAnswer,
      summary:
        `I found related material for "${query}". ` +
        'This is currently a mock LENS response; the real retrieval engine will use your local knowledge base.',
    };
  }
}
