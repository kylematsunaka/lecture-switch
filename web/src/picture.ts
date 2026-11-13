/** Loading a picture the student adds, and saving it with its marks drawn in. */

import { exportSize, styleFor, type Mark } from './annotate'
import { drawScene, type Canvas2D } from './draw'

export const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024
// Python refuses more than 8 MB; leave room so a busy PNG can fall back to JPEG.
const MAX_SAVED_BYTES = 7 * 1024 * 1024
const JPEG_QUALITY = 0.92

export interface LoadedPicture {
  image: CanvasImageSource
  width: number
  height: number
  /** Photos stay JPEG; screenshots and diagrams stay PNG so text stays sharp. */
  mime: 'image/png' | 'image/jpeg'
  name: string
}

export class PictureError extends Error {
  override name = 'PictureError'
}

/** Why a file can't be used, or null when it can. */
export function pictureProblem(file: Pick<File, 'type' | 'size'>): string | null {
  if (!(ACCEPTED_TYPES as readonly string[]).includes(file.type)) {
    return 'Use a PNG, JPEG, GIF or WebP picture.'
  }
  if (file.size > MAX_SOURCE_BYTES) return 'Pictures must be under 25 MB.'
  return null
}

/** The first image among pasted or dropped files, or null. */
export function firstImageFile(files: FileList | readonly File[] | null | undefined): File | null {
  if (files === null || files === undefined) return null
  return Array.from(files).find((file) => file.type.startsWith('image/')) ?? null
}

export async function loadPicture(file: File): Promise<LoadedPicture> {
  const problem = pictureProblem(file)
  if (problem !== null) throw new PictureError(problem)
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (image.naturalWidth === 0 || image.naturalHeight === 0) {
      throw new PictureError('That picture is empty.')
    }
    return {
      image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      mime: file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
      name: file.name,
    }
  } catch (error) {
    if (error instanceof PictureError) throw error
    throw new PictureError("That picture couldn't be opened. Try a PNG or JPEG.")
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The picture with its marks drawn in, as base64 ready for Python. */
export function exportPicture(
  picture: LoadedPicture,
  marks: readonly Mark[],
): { data: string; mime: 'image/png' | 'image/jpeg' } {
  const size = exportSize(picture.width, picture.height)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d') as Canvas2D | null
  if (context === null) throw new PictureError("This screen can't draw pictures.")
  drawScene(
    context,
    {
      image: picture.image,
      width: picture.width,
      height: picture.height,
      marks,
      style: styleFor(picture.width, picture.height),
      selectedId: null,
    },
    size.scale,
  )
  let mime = picture.mime
  let data = base64Of(canvas.toDataURL(mime, JPEG_QUALITY))
  if (mime === 'image/png' && (data.length * 3) / 4 > MAX_SAVED_BYTES) {
    mime = 'image/jpeg'
    data = base64Of(canvas.toDataURL(mime, JPEG_QUALITY))
  }
  return { data, mime }
}

/** The base64 part of a data: URL. */
export function base64Of(dataUrl: string): string {
  const comma = dataUrl.indexOf(',')
  if (!dataUrl.startsWith('data:') || comma < 0)
    throw new PictureError('The picture could not be saved.')
  return dataUrl.slice(comma + 1)
}
