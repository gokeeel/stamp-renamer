import { ChangeDetectionStrategy, Component, computed, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { EngineService, InputFile } from './engine/engine.service';
import { StampRow } from './engine/batch';
import { download, fromDrop, fromInput, isClutter } from './files';
import { StampTable } from './ui/stamp-table';
import { SheetView } from './ui/sheet-view';
import { toCsv } from './export/csv';

@Component({
  selector: 'app-root',
  imports: [StampTable, SheetView],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly engine = inject(EngineService);
  protected readonly rows = this.engine.rows;
  protected readonly progress = this.engine.progress;
  protected readonly view = signal<'table' | 'sheet'>('table');
  protected readonly exportOpen = signal(false);
  protected readonly exporting = signal('');
  protected readonly dragging = signal(false);
  protected readonly batchName = signal('stamps');
  protected readonly preview = signal<StampRow | null>(null);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('previewCanvas');
  private readonly now = signal(Date.now());

  protected readonly tiles = computed(() => {
    const rows = this.rows(), n = (s: string) => rows.filter((r) => r.status === s).length;
    return [
      { label: 'Pages read', value: rows.filter((r) => r.page).length, icon: 'bx-file' },
      { label: 'Renamed', value: n('Renamed'), icon: 'bx-check-circle' },
      { label: 'Duplicates', value: n('Duplicate'), icon: 'bx-copy' },
      { label: 'To check', value: n('Check'), icon: 'bx-error' },
      { label: 'No stamp found', value: n('No stamp found'), icon: 'bx-search-alt' },
      { label: 'Errors', value: n('Error'), icon: 'bx-x-circle' },
    ];
  });
  protected readonly elapsed = computed(() => {
    const s = Math.max(0, Math.round((this.now() - this.progress().startedAt) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });
  protected readonly percent = computed(() => {
    const p = this.progress();
    return p.files && p.pages ? Math.round((p.done / p.pages) * (p.fileNo / p.files) * 100) : 0; // share of pages found so far x share of files opened
  });

  constructor() { setInterval(() => this.progress().running && this.now.set(Date.now()), 1000); }

  @HostListener('window:beforeunload', ['$event'])
  protected warnIfRunning(e: BeforeUnloadEvent) { if (this.progress().running) e.preventDefault(); }

  protected async onDrop(e: DragEvent) {
    e.preventDefault();
    this.dragging.set(false);
    if (e.dataTransfer) this.start(await fromDrop(e.dataTransfer.items));
  }

  protected onPick(input: HTMLInputElement) {
    if (input.files?.length) this.start(fromInput(input.files));
    input.value = ''; // picking the same folder again must fire change
  }

  private start(inputs: InputFile[]) {
    const files = inputs.filter((i) => !isClutter(i.path)).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    if (!files.length || this.progress().running) return;
    this.batchName.set(files[0].path.includes('/') ? files[0].path.split('/')[0] : 'stamps');
    this.engine.clear();
    this.preview.set(null);
    this.engine.run(files);
  }

  protected async export(kind: 'csv' | 'xlsx' | 'zip') {
    this.exportOpen.set(false);
    this.exporting.set(kind.toUpperCase());
    const name = `${this.batchName()}-renamed-${new Date().toISOString().slice(0, 10)}`;
    try {
      if (kind === 'csv') download(new Blob([toCsv(this.rows())], { type: 'text/csv' }), `${name}.csv`);
      if (kind === 'xlsx') download(await (await import('./export/xlsx')).toXlsx(this.rows()), `${name}.xlsx`);
      if (kind === 'zip') download(await (await import('./export/zip')).toZip(this.rows(), this.engine.files), `${name}.zip`);
    } finally {
      this.exporting.set('');
    }
  }

  protected async showPreview(r: StampRow) {
    this.preview.set(r);
    const img = await this.engine.preview(r.path, r.page);
    const c = this.canvas()?.nativeElement;
    if (!img || !c || this.preview() !== r) return;
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(img, 0, 0);
  }
}
