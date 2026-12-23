import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError, TimeoutError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConversationStateService } from '../../../../core/services/conversation-state.service';
import { LensApiService, type AskModelStatus, type LensConversation } from '../../../../core/services/lens-api.service';
import { AskPage } from './ask-page';

describe('Ask source suggestions', () => {
  let fixture: ComponentFixture<AskPage>;
  let routeParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let active: BehaviorSubject<LensConversation | null>;
  const api = { listAskSuggestions: vi.fn(), listSourceCategories: vi.fn(), getAskModel: vi.fn(), setAskModel: vi.fn() };
  const offline: AskModelStatus = { connection: 'offline', selectedModel: null, modelStatus: 'off', models: [] };
  const conversationState = {
    get activeConversation() {
      return active.value;
    },
    get activeConversation$() {
      return active.asObservable();
    },
    loadConversation: vi.fn(),
    saveTurn: vi.fn(),
    startNewChat: () => active.next(null),
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    api.listSourceCategories.mockReturnValue(of({ categories: [] }));
    api.getAskModel.mockReturnValue(of(offline));
    active = new BehaviorSubject<LensConversation | null>(null);
    routeParams = new BehaviorSubject(convertToParamMap({}));
    conversationState.loadConversation.mockReturnValue(of(null));
    await TestBed.configureTestingModule({
      imports: [AskPage],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: routeParams.asObservable() } },
        { provide: LensApiService, useValue: api },
        { provide: ConversationStateService, useValue: conversationState },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(AskPage);
  });

  it('checks Ollama and lets the user save an installed model or use excerpts only', async () => {
    const installed = 'owner/custom:latest';
    const connected: AskModelStatus = { ...offline, connection: 'connected', models: ['qwen3:4b', installed] };
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    api.getAskModel.mockReturnValueOnce(of(offline)).mockReturnValueOnce(of(offline)).mockReturnValueOnce(of(connected));
    api.setAskModel.mockReturnValueOnce(of({ ...connected, selectedModel: installed, modelStatus: 'ready' }))
      .mockReturnValueOnce(of(connected));
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const trigger = root.querySelector<HTMLButtonElement>('.model-trigger')!;
    expect(trigger.textContent).toContain('Offline');
    expect(trigger.querySelector('.lens-badge-danger')).not.toBeNull();
    trigger.click();
    fixture.detectChanges();
    const dialog = root.querySelector<HTMLElement>('[role="dialog"]')!;
    const action = (label: string) => [...dialog.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === label)!;
    expect(dialog.textContent).toContain('Ollama is offline');
    action('Check connection').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(trigger.textContent).toContain('Connected');
    expect(trigger.querySelector('.lens-badge-success')).not.toBeNull();

    for (const [label, model] of [[installed, installed], ['Source excerpts only', null]] as const) {
      const select = dialog.querySelector<HTMLSelectElement>('#ask-model-choice')!;
      select.value = [...select.options].find((option) => option.text === label)!.value;
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      action('Save selection').click();
      fixture.detectChanges();
      expect(api.setAskModel).toHaveBeenLastCalledWith(model);
      expect(trigger.textContent).toContain(model ? 'Ready' : 'Connected');
      expect(trigger.querySelector('.lens-badge-success')).not.toBeNull();
    }
  });

  it('highlights an Ollama timeout and a connection check that receives no response from LENS', () => {
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    api.getAskModel.mockReturnValueOnce(of({ ...offline, connection: 'not-responding' }))
      .mockReturnValueOnce(throwError(() => new TimeoutError()));
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const trigger = root.querySelector<HTMLButtonElement>('.model-trigger')!;
    expect(trigger.querySelector('.lens-badge-warning')?.textContent).toContain('Not responding');
    trigger.click();
    fixture.detectChanges();
    expect(trigger.querySelector('.lens-badge-warning')?.textContent).toContain('Not responding');
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('LENS took too long to check the connection');
  });

  it('keeps the badge current while Ask is visible without interrupting the model picker', () => {
    const ready: AskModelStatus = {
      connection: 'connected', modelStatus: 'ready', selectedModel: 'qwen3:4b', models: ['qwen3:4b'],
    };
    const refresh = new Subject<AskModelStatus>();
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    api.getAskModel.mockReturnValue(of(ready)).mockReturnValueOnce(of(ready)).mockReturnValueOnce(refresh);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

    try {
      fixture.detectChanges();
      const trigger = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.model-trigger')!;
      vi.advanceTimersByTime(30_000);
      fixture.detectChanges();
      expect(api.getAskModel).toHaveBeenCalledTimes(2);
      expect(trigger.textContent).toContain('Ready');

      refresh.next(offline);
      refresh.complete();
      fixture.detectChanges();
      expect(trigger.querySelector('.lens-badge-danger')?.textContent).toContain('Offline');

      visibility.mockReturnValue('hidden');
      vi.advanceTimersByTime(30_000);
      expect(api.getAskModel).toHaveBeenCalledTimes(2);

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      fixture.detectChanges();
      expect(api.getAskModel).toHaveBeenCalledTimes(3);
      expect(trigger.querySelector('.lens-badge-success')?.textContent).toContain('Ready');

      trigger.click();
      fixture.detectChanges();
      expect(api.getAskModel).toHaveBeenCalledTimes(4);
      vi.advanceTimersByTime(30_000);
      expect(api.getAskModel).toHaveBeenCalledTimes(4);

      fixture.destroy();
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(30_000);
      expect(api.getAskModel).toHaveBeenCalledTimes(4);
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it('uses current source suggestions on Ask and refreshes them for a new chat', async () => {
    const carQuestion = 'How do I maintain my car battery?';
    const relationshipQuestion = 'What do my sources say about dating and relationships?';
    api.listAskSuggestions
      .mockReturnValueOnce(of({ suggestions: [{ title: carQuestion, description: 'From Car Clinic' }] }))
      .mockReturnValueOnce(of({ suggestions: [{ title: relationshipQuestion, description: 'From Better Conversations' }] }));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.suggestion-title')?.textContent).toContain(carQuestion);
    expect(root.querySelector('.suggestion-description')?.textContent).toContain('Car Clinic');

    root.querySelector<HTMLButtonElement>('.suggestion-card')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelector('textarea')?.value).toBe(carQuestion);
    expect(conversationState.saveTurn).not.toHaveBeenCalled();

    routeParams.next(convertToParamMap({ chat: 'saved-conversation' }));
    routeParams.next(convertToParamMap({}));
    fixture.detectChanges();
    expect(root.querySelector('.suggestion-title')?.textContent).toContain(relationshipQuestion);
    expect(root.textContent).not.toContain(carQuestion);
    expect(api.listAskSuggestions).toHaveBeenCalledTimes(2);
  });

  it('offers a retry when suggestions fail and links to Sources when the list is empty', () => {
    api.listAskSuggestions
      .mockReturnValueOnce(throwError(() => new Error('Unavailable')))
      .mockReturnValueOnce(of({ suggestions: [] }));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.suggestion-feedback[role="alert"]')?.textContent).toContain('Retry');
    root.querySelector<HTMLButtonElement>('.suggestion-feedback button')!.click();
    fixture.detectChanges();
    expect(root.querySelector('.suggestion-feedback a')?.getAttribute('href')).toBe('/sources');
    expect(root.querySelector('.suggestion-card')).toBeNull();
  });

  it('submits source categories instead of using the default answer for that question', () => {
    api.listSourceCategories.mockReturnValue(of({ categories: [
      { id: 1, name: 'Health', sourceKeys: ['shared'] },
      { id: 2, name: 'Relationships', sourceKeys: ['shared'] },
    ] }));
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    conversationState.saveTurn.mockReturnValue(of({ conversation: { id: 'saved' }, created: true }));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelectorAll<HTMLInputElement>('.ask-category-picker input').forEach((choice) => choice.click());
    fixture.componentInstance.question = 'What matters for a healthy relationship?';
    fixture.componentInstance.ask();
    expect(conversationState.saveTurn).toHaveBeenCalledWith({
      conversationId: null, question: 'What matters for a healthy relationship?', mode: 'all', categoryIds: [1, 2],
    });
  });

  it('sends an unscoped question to the server and explains partial evidence', () => {
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    conversationState.saveTurn.mockReturnValue(of({ conversation: { id: 'saved' }, created: true }));
    fixture.detectChanges();
    fixture.componentInstance.question = 'How do electric car batteries handle extreme heat?';
    fixture.componentInstance.ask();
    expect(conversationState.saveTurn).toHaveBeenCalledWith({
      conversationId: null, question: 'How do electric car batteries handle extreme heat?', mode: 'all', categoryIds: [],
    });
    active.next({
      id: 'saved', title: 'Battery', createdAt: '', updatedAt: '', turnCount: 1,
      turns: [{
        id: 1, question: 'How do electric car batteries handle extreme heat?', mode: 'all', createdAt: '',
        answer: {
          kind: 'local-knowledge-v1', categories: [], outcome: 'related', indexing: false,
          comparison: { question: '', sources: [], highlights: [{
            id: 'passage:1', title: 'Battery storage', text: 'Store batteries at a moderate temperature.',
            url: 'https://www.youtube.com/watch?v=abc', versionId: 2, startSeconds: 12, endSeconds: 20, sourceKeys: [],
          }] },
        },
      }],
    });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('only match part of your question');
    expect(root.textContent).toContain('Related excerpts');
    expect(root.textContent).toContain('Store batteries at a moderate temperature.');
  });

  it('highlights a model timeout on the saved answer and still renders its source excerpts', () => {
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    fixture.detectChanges();
    active.next({
      id: 'saved', title: 'Battery', createdAt: '', updatedAt: '', turnCount: 1,
      turns: [{
        id: 1, question: 'What temperature is recommended?', mode: 'all', createdAt: '',
        answer: {
          kind: 'local-knowledge-v1', categories: [], outcome: 'matches', indexing: false,
          synthesis: { status: 'unavailable', reason: 'timeout' },
          comparison: { question: '', sources: [], highlights: [{
            id: 'passage:1', title: 'Battery storage', text: 'Store batteries at a moderate temperature.',
            url: 'https://www.youtube.com/watch?v=abc', versionId: 2, startSeconds: 12, endSeconds: 20, sourceKeys: [],
          }] },
        },
      }],
    });
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.conversation-turn .lens-badge-warning')?.textContent).toContain('Local model timed out');
    expect(root.textContent).toContain('Source excerpts');
    expect(root.textContent).toContain('Store batteries at a moderate temperature.');
  });

  it('shows when earlier chat evidence was used and asks for a topic when it is missing', () => {
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    fixture.detectChanges();
    active.next({
      id: 'saved', title: 'Battery', createdAt: '', updatedAt: '', turnCount: 2,
      turns: [{
        id: 2, question: 'What about winter?', mode: 'all', createdAt: '',
        answer: {
          kind: 'local-knowledge-v1', categories: [], outcome: 'related', indexing: false, contextTurnId: 1,
          comparison: { question: '', sources: [], highlights: [{
            id: 'passage:1', title: 'Battery storage', text: 'Store batteries at a moderate temperature.',
            url: 'https://www.youtube.com/watch?v=abc', versionId: 2, startSeconds: 12, endSeconds: 20, sourceKeys: [],
          }] },
        },
      }, {
        id: 3, question: 'Why?', mode: 'all', createdAt: '',
        answer: {
          kind: 'local-knowledge-v1', categories: [], outcome: 'needs-context', indexing: false,
          comparison: { question: '', sources: [], highlights: [] },
        },
      }],
    });
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.conversation-turn .lens-badge-blue')).toHaveLength(1);
    expect(root.textContent).toContain('Used earlier chat context');
    expect(root.textContent).toContain('Related excerpts');
    expect(root.textContent).toContain('Name the topic you want to ask about.');
  });

  it('displays a local synthesis separately from source excerpts and links its evidence', () => {
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    fixture.detectChanges();
    active.next({
      id: 'saved', title: 'Battery', createdAt: '', updatedAt: '', turnCount: 1,
      turns: [{
        id: 1, question: 'What temperature is recommended?', mode: 'all', createdAt: '',
        answer: {
          kind: 'local-knowledge-v1', categories: [], outcome: 'matches', indexing: false,
          synthesis: { status: 'generated', model: 'qwen3:4b', missing: 'The excerpt gives no exact temperature.',
            blocks: [{ text: 'The source suggests storing batteries somewhere temperate.', passageIds: ['passage:1'] }],
          },
          comparison: { question: '', sources: [], highlights: [{
            id: 'passage:1', title: 'Battery storage', text: 'Store batteries at a moderate temperature.',
            url: 'https://www.youtube.com/watch?v=abc', versionId: 2, startSeconds: 12, endSeconds: 20, sourceKeys: [],
          }] },
        },
      }],
    });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const synthesis = root.querySelector('[aria-label="Local AI synthesis"]')!;
    expect(synthesis.textContent).toContain('The excerpt gives no exact temperature.');
    expect(synthesis.querySelector('a')?.getAttribute('href')).toContain('t=12s');
    expect(root.querySelector('[aria-label="Source excerpts"] blockquote')?.textContent).toContain('Store batteries at a moderate temperature.');
  });

  it('lets the user stop an in-progress answer and keeps the question in the composer', () => {
    const pending = new Subject<unknown>();
    api.listAskSuggestions.mockReturnValue(of({ suggestions: [] }));
    conversationState.saveTurn.mockReturnValue(pending);
    fixture.detectChanges();
    fixture.componentInstance.question = 'How should I charge the battery?';
    fixture.componentInstance.ask();
    fixture.detectChanges();
    expect(pending.observed).toBe(true);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.ask-stop')!.click();
    fixture.detectChanges();
    expect(pending.observed).toBe(false);
    expect(fixture.componentInstance.question).toBe('How should I charge the battery?');
    expect(fixture.componentInstance.savingConversation).toBe(false);
  });
});
