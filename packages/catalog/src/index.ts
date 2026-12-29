import data from "../apps.json";

/** `building` apps can be launched once installed. `planned` apps are only listed. */
export type AppStage = "building" | "planned";

export interface WillaApp {
  /** Also the name of the app's executable and of its native file extension. */
  id: string;
  name: string;
  summary: string;
  /** One or two short sentences, shown beside the app in the installers. No quotation marks. */
  description: string;
  color: string;
  stage: AppStage;
  /** File extensions the hub hands to this app, lower case and without the dot. */
  opens: string[];
}

export const apps = data as WillaApp[];

export function appById(id: string): WillaApp | undefined {
  return apps.find((app) => app.id === id);
}
