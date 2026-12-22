import { Info } from "lucide-react";
import type {ReactNode} from "react";
import "./compact.css";

export function Hint({label,children}:{label:string;children:ReactNode}){
  return <details className="hint"><summary aria-label={label}><Info size={17} aria-hidden="true"/></summary>
    <div>{children}</div>
  </details>
}
export function Delta({value,children}:{value:number;children:ReactNode}){
  return <span className="delta" data-sign={value>0?"gain":value<0?"loss":"flat"}>{children}</span>
}
