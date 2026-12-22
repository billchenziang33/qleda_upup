export const personalCalendarOwners = [
  { id: "bill", name: "Bill", initials: "B" }
] as const;

export type PersonalCalendarOwnerId = (typeof personalCalendarOwners)[number]["id"];

export function getPersonalCalendarOwner(ownerId: string | null | undefined) {
  return personalCalendarOwners.find((owner) => owner.id === ownerId) ?? personalCalendarOwners[0];
}
