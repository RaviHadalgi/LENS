import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { throwError } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { Topbar } from './topbar';

it('opens and dismisses the avatar menu and leaves a failed sign-out available to retry', () => {
  const signOut = vi.fn().mockReturnValue(throwError(() => new Error('Offline')));
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AuthService, useValue: { signOut } }],
  });
  const fixture = TestBed.createComponent(Topbar);
  fixture.detectChanges();
  const header: HTMLElement = fixture.nativeElement;
  const menu = header.querySelector<HTMLDetailsElement>('details')!;
  const avatar = menu.querySelector('summary')!;

  expect(menu.open).toBe(false);
  avatar.click();
  expect(menu.open).toBe(true);
  expect(menu.querySelector('a')?.getAttribute('href')).toBe('/change-password?returnTo=%2F');

  menu.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(avatar);

  avatar.click();
  header.querySelector('.page-title')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(menu.open).toBe(false);

  avatar.click();
  menu.querySelector('button')!.click();
  fixture.detectChanges();
  expect(signOut).toHaveBeenCalledOnce();
  expect(menu.open).toBe(true);
  expect(menu.querySelector('[role="alert"]')?.textContent).toContain('Could not sign out');
  expect(menu.querySelector('button')?.disabled).toBe(false);
});
