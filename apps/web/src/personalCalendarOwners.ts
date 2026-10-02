export const personalCalendarOwners = [
  { id: "bill", name: "Bill", initials: "B" },
  { id: "kevin", name: "Kevin", initials: "K" },
  { id: "lan", name: "Lan", initials: "L" },
  { id: "monica", name: "Monica", initials: "M" }
] as const;

export type PersonalCalendarOwnerId = (typeof personalCalendarOwners)[number]["id"];

export function getPersonalCalendarOwner(ownerId: string | null | undefined) {
  return personalCalendarOwners.find((owner) => owner.id === ownerId) ?? null;
}
