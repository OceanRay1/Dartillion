export interface Screen {
  /** Same key means the same screen: update it in place instead of rebuilding. */
  readonly key: string;
  readonly el: HTMLElement;
  /** Re-read state after a change event. */
  refresh?(): void;
  /** Called every animation frame. */
  frame?(now: number): void;
  /** Where focus goes when the screen appears. */
  focusTarget?(): HTMLElement | null;
  destroy?(): void;
}
