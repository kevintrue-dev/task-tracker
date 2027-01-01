function isRealDate(text: string) {
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return false
  return text === date.toISOString().slice(0, 10) // is the date that comes back the same as text?
}

export function findTaskError(body: Record<string, unknown>) {
  const { title, description, projectId, dueDate, tags } = body

  if (
    title !== undefined &&
    (typeof title !== 'string' ||
      title.trim().length === 0 ||
      title.trim().length > 200)
  ) {
    return 'Title must be 1 to 200 characters.'
  }

  if (
    description !== undefined &&
    (typeof description !== 'string' || description.length > 2000)
  ) {
    return 'Description must be 2000 characters or fewer.'
  }

  if (
    projectId !== undefined &&
    (typeof projectId !== 'string' ||
      projectId.trim().length === 0 ||
      projectId.length > 50)
  ) {
    return 'invalid project'
  }

  if (
    dueDate !== undefined &&
    (typeof dueDate !== 'string' ||
      (dueDate !== '' &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !isRealDate(dueDate))))
  ) {
    return 'invalid due date'
  }

  if (
    tags !== undefined &&
    (!Array.isArray(tags) ||
      tags.length > 10 ||
      tags.some((tag) => typeof tag !== 'string') ||
      tags.some((tag) => tag.trim() === '') ||
      tags.some((tag) => tag.length > 30))
  ) {
    return 'invalid tags'
  }

  return undefined
}
