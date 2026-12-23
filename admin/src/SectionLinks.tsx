import { screenLink, type Screen } from './routes';

type Props = {
  app: string;
  dep: string;
  label: string;
  screen: Screen;
  links: ReadonlyArray<readonly [Screen, string]>;
};

export function SectionLinks({ app, dep, label, screen, links }: Props) {
  return (
    <nav className="section-links" aria-label={label}>
      {links.map(([page, title]) => (
        <a
          key={page}
          href={screenLink(app, dep, page)}
          aria-current={page === screen ? 'page' : undefined}
        >
          {title}
        </a>
      ))}
    </nav>
  );
}
