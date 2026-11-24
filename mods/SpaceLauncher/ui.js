import { div, svg } from "gpui-kit";
import { h_flex, Button } from "gpui-base";
import { theme } from "herdr";

// The installed folder name. Change only this if a name clash forces a rename.
export const MOD = "SpaceLauncher";
export const icon = name => `mods/${MOD}/icons/${name}.svg`;
export const stop = (_event, cx) => cx.stop_propagation();
export const tint = (color, alpha = "26") => (/^#[0-9a-f]{6}$/i.test(color) ? color + alpha : color);

// Codewalker's control family, as in the Git mod: 26px / 22px, 6px corners, 5px icon gap.
// Labelled ghosts keep their edge; icon-only ghosts don't.
export function button(id, label, action, o = {}) {
  const t = theme(), enabled = o.enabled !== false, size = o.small ? 22 : 26;
  const fg = !enabled ? t.dim : o.selected ? t.foreground : t.muted;
  return Button.new(id).h(size).flex_none().rounded(6).text_size(o.small ? 11 : 12).text_color(fg)
    .bg(o.selected ? t.selected : "#00000000")
    .when(Boolean(label), e => e.px(o.small ? 7 : 10)).when(!label, e => e.w(size))
    .when(Boolean(label), e => e.border_1().border_color(t.border))
    .when(enabled, e => e.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)))
    .when(Boolean(o.tooltip), e => e.tooltip(o.tooltip))
    .disabled(!enabled).accessibility_label(o.tooltip || label).on_mouse_down("left", stop)
    .on_click((_event, cx) => { cx.stop_propagation(); if (enabled) action(cx); })
    .child(h_flex().min_w(0).gap(5).items_center().justify_center().text_color(fg)
      .when(Boolean(o.icon), e => e.child(svg(icon(o.icon)).size(o.small ? 12 : 13).flex_none()))
      .when(Boolean(label), e => e.child(div().min_w(0).truncate().child(label))));
}
