import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import type { CompareAnswer } from '../../../../core/services/lens-api.service';
import { formatStatementTimestamp, getStatementSourceUrl, getVideoTitle } from '../../../sources/source-video';

@Component({
  selector: 'app-compare-result',
  imports: [NgTemplateOutlet],
  templateUrl: './compare-result.html',
  styleUrl: './compare-result.css',
})
export class CompareResult {
  readonly answer = input.required<CompareAnswer>();
  readonly showQuestion = input(true);
  readonly showSourceContext = input(true);
  readonly heading = input('Answer from your sources');
  protected readonly sourceNames = computed(() => new Map(
    this.answer().sources.map(({ sourceKey, name }) => [sourceKey, name]),
  ));
  protected readonly getVideoTitle = getVideoTitle;
  protected readonly formatStatementTimestamp = formatStatementTimestamp;
  protected readonly getStatementSourceUrl = getStatementSourceUrl;
}
