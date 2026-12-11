import { BoardImageItem } from '@inkbridge/shared';

export class ImageCache {
  private cache = new Map<string, { dataUrl: string; img: HTMLImageElement; ready: boolean }>();

  resolve(item: BoardImageItem, onLoad: () => void): HTMLImageElement | null {
    const existing = this.cache.get(item.id);
    if (existing && existing.dataUrl === item.dataUrl) {
      return existing.ready ? existing.img : null;
    }

    const img = new Image();
    if (item.dataUrl.startsWith('http://') || item.dataUrl.startsWith('https://')) {
      img.crossOrigin = 'anonymous';
    }
    const entry = { dataUrl: item.dataUrl, img, ready: false };
    this.cache.set(item.id, entry);
    img.onload = () => {
      entry.ready = true;
      onLoad();
    };
    img.src = item.dataUrl;
    return null;
  }
}
