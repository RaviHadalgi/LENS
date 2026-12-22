import { Component, inject, OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TrackerSessionService } from '../../../core/services/tracker-session.service';
import { Sidebar } from '../../sidebar/sidebar/sidebar';
import { Topbar } from '../../topbar/topbar/topbar';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, Sidebar, Topbar],
  templateUrl: './app-shell.html',
  styleUrl: './app-shell.css',
})
export class AppShell implements OnInit {
  private readonly trackerSession = inject(TrackerSessionService);

  ngOnInit(): void {
    this.trackerSession.record().subscribe();
  }
}
