import {createContext,useContext} from 'react';
import type {Workspace,WeatherSnapshot,Forecast} from '../../shared/types';
export type Page = 'today'|'locations'|'planner'|'menu'|'events'|'partners'|'logs'|'insights'|'briefs'|'settings';
export interface AppModel {
 state:Workspace; mode:'demo'|'cloud'; date:string; setDate:(v:string)=>void; weather:Record<string,WeatherSnapshot>;
 forecasts:Forecast[]; mutate:(fn:(s:Workspace)=>Workspace)=>boolean; notify:(text:string)=>void;
 savePlan:(f:Forecast)=>void; loadWeather:(locationId:string)=>Promise<void>; navigate:(p:Page)=>void;
 hasPendingChanges:boolean; saving:boolean; resetWorkspace:()=>Promise<void>; restoreWorkspace:()=>Promise<void>; leaveCloud:()=>void; reload:()=>Promise<void>; replaceState:(s:Workspace)=>void; revision:number; resetDemo:()=>void; userEmail:string;
}
export const WorkspaceContext=createContext<AppModel|null>(null);
export function useApp(){const value=useContext(WorkspaceContext);if(!value)throw new Error('Workspace context missing');return value;}
