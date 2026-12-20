export interface CoOrganizerCapacity {
  label: string;
  canAdd: boolean;
  reason?: string;
}

export function coOrganizerCapacity(count: number, limit?: number): CoOrganizerCapacity {
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0) {
    return { label: String(count), canAdd: false, reason: "Лимит соорганизаторов недоступен." };
  }

  const label = `${count}/${limit}`;
  if (count < limit) return { label, canAdd: true };
  return {
    label,
    canAdd: false,
    reason: limit === 0 ? "Назначение соорганизаторов отключено." : "Достигнут лимит соорганизаторов.",
  };
}
