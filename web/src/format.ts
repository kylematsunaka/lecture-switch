/** A deck path the way a student reads it: "Anatomy › Upper limb", not Anki's "Anatomy::Upper limb". */
export const deckLabel = (name: string): string =>
  name
    .split('::')
    .map((part) => part.trim())
    .join(' › ')
