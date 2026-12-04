/**
 * O perfil em uso no app da TV. Cada perfil guarda o proprio "Continuar
 * assistindo" e a propria "Minha lista" no navegador, em chaves separadas.
 *
 * O primeiro perfil (o que ja existia antes dos perfis) continua usando as
 * chaves antigas, sem sufixo: o historico de quem ja usava o app passa a ser
 * dele sem mover nada. O site nunca escolhe perfil e usa sempre essas chaves.
 */
let scope = ''

export function setProfileScope(next: string): void {
  scope = next
}

export function profileScope(): string {
  return scope
}

/** A chave de `base` para o perfil em uso. */
export function scopedKey(base: string): string {
  return scope ? `${base}@${scope}` : base
}
