export function sizedPhoto(url: string, width: number): string;
export function facePhoto(live: unknown): string;
export function readPhotos(look: unknown): {
  photos: any[]; spaces: any[]; flawed: any[]; missing: string[]; shots: number;
};
export function siteImages(look: unknown, media: unknown): {
  measured: number; widest: number | null; wide: boolean; heavy: any[];
};
export declare function photosFrom(answer: unknown, sent: { src: string; url: string; w: number | null; h: number | null; bytes: number }[]): object[] | null;
