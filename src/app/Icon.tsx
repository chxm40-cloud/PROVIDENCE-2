/**
 * Icons people pick for pages, dashboards and callouts. Stored as one string:
 *   "🔧"               an emoji (or any short text)
 *   "lucide:Factory"   a built-in line icon, drawn in the theme colour
 *   "svg:<svg …>"      an uploaded or pasted SVG, sanitized on save and again on render
 * All variants render at 1em, so the surrounding font-size decides how big they are.
 */
import type { ReactNode } from "react";
import {
  Activity, AlarmClock, Anchor, Archive, Atom, Award, Battery, Beaker, Bell, Bolt, Book, BookOpen, Bot, Box, Boxes,
  Brain, Briefcase, Bug, Building2, Cable, Calculator, Calendar, Camera, Car, ChartBar, ChartLine, ChartPie,
  CircuitBoard, ClipboardList, Clock, Cloud, Code, Cog, Compass, Component, Container, Cpu, Database, Droplet, Eye,
  Factory, Fan, FileText, Flag, Flame, FlaskConical, Folder, Forklift, Gauge, Gem, Globe, Hammer, HardDrive, Heart,
  House, Inbox, Key, Lamp, Layers, LayoutDashboard, Leaf, Lightbulb, Link, Lock, Mail, Map, MapPin, Microchip,
  Microscope, Monitor, Moon, Mountain, Network, NotebookPen, Package, Pencil, Phone, Pipette, Plane, Plug, Power, Radar, Radio,
  Rocket, Route, Ruler, Satellite, Scale, Server, Shield, ShieldCheck, Ship, Sigma, Signal, SlidersHorizontal,
  Snowflake, Sparkles, SquareFunction, Star, Sun, Table, Tag, Target, Terminal, Thermometer, Timer, TrendingUp, Truck,
  Users, Variable, Wallet, Warehouse, Waves, Waypoints, Weight, Wifi, Wind, Workflow, Wrench, Zap,
  type LucideIcon,
} from "lucide-react";
import { cleanSvg } from "@/lib/svg";

export const LINE_ICONS: Record<string, LucideIcon> = {
  Activity, AlarmClock, Anchor, Archive, Atom, Award, Battery, Beaker, Bell, Bolt, Book, BookOpen, Bot, Box, Boxes,
  Brain, Briefcase, Bug, Building2, Cable, Calculator, Calendar, Camera, Car, ChartBar, ChartLine, ChartPie,
  CircuitBoard, ClipboardList, Clock, Cloud, Code, Cog, Compass, Component, Container, Cpu, Database, Droplet, Eye,
  Factory, Fan, FileText, Flag, Flame, FlaskConical, Folder, Forklift, Gauge, Gem, Globe, Hammer, HardDrive, Heart,
  House, Inbox, Key, Lamp, Layers, LayoutDashboard, Leaf, Lightbulb, Link, Lock, Mail, Map, MapPin, Microchip,
  Microscope, Monitor, Moon, Mountain, Network, NotebookPen, Package, Pencil, Phone, Pipette, Plane, Plug, Power, Radar, Radio,
  Rocket, Route, Ruler, Satellite, Scale, Server, Shield, ShieldCheck, Ship, Sigma, Signal, SlidersHorizontal,
  Snowflake, Sparkles, SquareFunction, Star, Sun, Table, Tag, Target, Terminal, Thermometer, Timer, TrendingUp, Truck,
  Users, Variable, Wallet, Warehouse, Waves, Waypoints, Weight, Wifi, Wind, Workflow, Wrench, Zap,
};

export const EMOJI = [
  "◈", "◆", "▲", "●", "■", "★", "⬢", "⚙", "⚡", "🔧", "🔩", "🛠", "⚗", "🧪", "🔬", "📐",
  "📏", "🧭", "🗺", "📦", "🚚", "🏭", "🏗", "🔥", "💧", "🌡", "📈", "📊", "📋", "📁",
  "🗂", "📝", "✏", "📌", "🎯", "🚀", "🧠", "💡", "🔒", "🔑", "🛰", "🌍", "⏱", "⏰", "📅",
  "✅", "⚠️", "ℹ️", "❗", "💬", "📧", "👥", "🤝", "💶", "🧾", "🖥", "🔌", "📡", "🤖", "🧯",
  "🔋", "🧲", "🪛", "⛽", "🌊", "❄️", "☀️", "🌱", "🏁", "🧩", "🎛", "📟", "🗜", "⚖",
];

export const isSvgIcon = (icon?: string) => !!icon?.startsWith("svg:");

interface Props {
  icon?: string;
  /** Shown when there is no icon (or the stored one can't be drawn). */
  fallback?: ReactNode;
  className?: string;
}

/** Renders any stored icon at 1em. */
export function Icon({ icon, fallback = null, className = "" }: Props) {
  if (!icon) return <>{fallback}</>;
  if (icon.startsWith("lucide:")) {
    const L = LINE_ICONS[icon.slice(7)];
    if (!L) return <>{fallback}</>;
    return (
      <span className={`pv-icon ${className}`} aria-hidden>
        <L size="1em" strokeWidth={1.8} />
      </span>
    );
  }
  if (icon.startsWith("svg:")) {
    const svg = cleanSvg(icon.slice(4));
    if (!svg) return <>{fallback}</>;
    return <span className={`pv-icon ${className}`} aria-hidden dangerouslySetInnerHTML={{ __html: svg }} />;
  }
  return <span className={`pv-emoji ${className}`}>{icon}</span>;
}

/** Plain-text form of an icon, for places that can only show text (e.g. <option>). */
export const iconText = (icon?: string) => (icon && !icon.startsWith("lucide:") && !icon.startsWith("svg:") ? icon : "");
