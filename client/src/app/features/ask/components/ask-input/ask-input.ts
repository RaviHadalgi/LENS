import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { LensButton } from '../../../../shared/components/lens-button/lens-button';

@Component({
  selector: 'app-ask-input',
  imports: [FormsModule, LensButton],
  templateUrl: './ask-input.html',
  styleUrl: './ask-input.css',
})
export class AskInput {
  @Input() value = '';
  @Input() busy = false;
  @Input() scoped = false;

  @Output() valueChange = new EventEmitter<string>();
  @Output() submitted = new EventEmitter<void>();

  handleInput(value: string): void {
    this.valueChange.emit(value);
  }

  handleEnter(event: Event): void {
    const keyboardEvent = event as KeyboardEvent;

    if (keyboardEvent.shiftKey) {
      return;
    }

    keyboardEvent.preventDefault();
    this.submit();
  }

  submit(): void {
    if (!this.busy) this.submitted.emit();
  }
}
