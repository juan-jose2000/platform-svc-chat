import type { ChineseScript } from '../translation/core/chinese.js';

/** Idioma de una persona según users. Ambos pueden faltar. */
export interface LanguageProfile {
  nativeLanguage: string | null;
  chineseScript: ChineseScript | null;
}

/** Pregunta a platform-svc-users el idioma de una persona. Si no se puede saber, lanza 503. */
export abstract class LanguageClient {
  abstract getLanguageProfile(userId: string): Promise<LanguageProfile>;
}

/** Solo desarrollo y pruebas: devuelve los perfiles que se le den; quien no aparece no tiene idioma. */
export class FakeLanguageClient extends LanguageClient {
  constructor(
    private readonly profiles: Record<string, Partial<LanguageProfile>> = {},
  ) {
    super();
  }

  async getLanguageProfile(userId: string): Promise<LanguageProfile> {
    const p = this.profiles[userId.toLowerCase()];
    return {
      nativeLanguage: p?.nativeLanguage ?? null,
      chineseScript: p?.chineseScript ?? null,
    };
  }
}
