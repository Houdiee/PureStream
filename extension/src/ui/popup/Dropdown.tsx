import { useContext, type ReactNode } from "react";
import { Select } from "@base-ui/react";
import { ChevronDownIcon } from "../shared/icons";
import { PortalContainer } from "../shared/portal";
import { MENU, MENU_ITEM } from "../shared/theme";

export type DropdownItem<T> = { value: T; label: string; prefix?: ReactNode };

const Choice = ({ item }: { item: DropdownItem<unknown> }) => (
  <>
    {item.prefix}
    {item.label}
  </>
);

// The one dropdown: themed, instead of the OS's native <select> list.
export const Dropdown = <T extends string | number>({
  value,
  items,
  onChange,
  label,
  size,
  className,
  fixedWidth = false,
}: {
  value: T;
  items: DropdownItem<T>[];
  onChange: (value: T) => void;
  label: string;
  // Padding and text size, shared by the button and the options so the open list lines up over it.
  size: string;
  className: string;
  // As wide as the longest option, so a row of them doesn't jump when one changes.
  fixedWidth?: boolean;
}) => {
  const container = useContext(PortalContainer);

  return (
    <Select.Root<T> value={value} onValueChange={(next) => next !== null && onChange(next)} modal={false}>
      <Select.Trigger aria-label={label} className={`flex cursor-pointer items-center gap-1 whitespace-nowrap ${size} ${className}`}>
        <span className="grid">
          {fixedWidth &&
            items.map((item) => (
              <span key={item.value} aria-hidden className="invisible col-start-1 row-start-1 flex items-center gap-1.5">
                <Choice item={item} />
              </span>
            ))}
          <Select.Value className="col-start-1 row-start-1 flex items-center gap-1.5">
            {(v: T) => {
              const item = items.find((i) => i.value === v);
              return item && <Choice item={item} />;
            }}
          </Select.Value>
        </span>
        <ChevronDownIcon className="size-3 shrink-0 opacity-50" />
      </Select.Trigger>
      {/* Below the button, options in line with it; fixed, as the overlay's layer offsets absolute positions. */}
      <Select.Portal container={container}>
        <Select.Positioner
          alignItemWithTrigger={false}
          positionMethod="fixed"
          side="bottom"
          align="start"
          sideOffset={2}
          collisionPadding={8}
          className="z-[2147483647]"
        >
          <Select.Popup className={`${MENU} min-w-[calc(var(--anchor-width)+var(--spacing)*2)] -translate-x-1`}>
            {items.map((item) => (
              <Select.Item key={item.value} value={item.value} className={`${MENU_ITEM} ${size}`}>
                {item.prefix}
                <Select.ItemText>{item.label}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
};
