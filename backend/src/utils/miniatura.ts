import sharp from 'sharp';

/**
 * Miniaturas WebP das fotos que o site mostra. A foto original de lote chega com 1920px e ~450 KB
 * e aparece num card de 195px: um leilão de 30 lotes baixava 13 MB. A miniatura fica em
 * thumb/<nome original>.webp, no mesmo bucket, e o site cai na original se ela não existir
 * (o Delphi ainda envia sem miniatura; a rotina de miniaturas cobre esses depois).
 */
const LARGURAS: Array<[RegExp, number]> = [
  [/^lote_[1-4]_img_\d+\.jpg$/i, 800],
  [/^mobile_leilao_img_\d+\.png$/i, 1080],
  [/^desktop_leilao_img_\d+\.png$/i, 1600],
];

export const PREFIXO_MINIATURA = 'thumb/';
export const QUALIDADE_MINIATURA = 75;
// Mesmo nome a cada novo envio: cache curto para a foto trocada aparecer no mesmo dia
export const CACHE_MINIATURA = 'public, max-age=3600';

/** Largura da miniatura para a key original, ou null se essa imagem não tem miniatura. */
export function larguraMiniatura(key: string): number | null {
  const achou = LARGURAS.find(([re]) => re.test(key));
  return achou ? achou[1] : null;
}

export function keyMiniatura(key: string): string {
  return PREFIXO_MINIATURA + key.replace(/\.[a-z]+$/i, '.webp');
}

export async function gerarWebp(original: Buffer, largura: number): Promise<Buffer> {
  return sharp(original, { failOn: 'none' })
    .rotate() // respeita a orientação EXIF da foto do celular
    .resize({ width: largura, withoutEnlargement: true })
    .webp({ quality: QUALIDADE_MINIATURA })
    .toBuffer();
}
