/** Picks the reply voice's language from the text: Indonesian when it carries common Indonesian words. */
const ID_WORDS = new Set(
  'yang dan di ke dari untuk dengan ini itu tidak ada sudah belum saya kamu mau bisa akan atau juga karena sebuah satu mang kalau jadi lagi sedang oleh pada telah masih apakah aku nggak gak buka baik siap maaf coba'.split(
    ' ',
  ),
);
export function guessLanguage(text: string): 'id' | 'en' {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0) return 'en';
  const hits = words.filter((w) => ID_WORDS.has(w)).length;
  return hits / words.length >= 0.12 ? 'id' : 'en';
}
