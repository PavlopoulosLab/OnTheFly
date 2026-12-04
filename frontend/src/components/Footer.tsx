import { displayVersion } from '../version'

export default function Footer({ version }: { version?: string }) {
  return (
    <footer className="site-footer">
      <p>
        OnTheFly{version ? ` ${displayVersion(version)}` : ''} ·{' '}
        <a href="https://www.pavlopouloslab.info/" target="_blank" rel="noopener noreferrer">
          Bioinformatics and Integrative Biology Lab
        </a>{' '}
        ·{' '}
        <a href="https://www.fleming.gr" target="_blank" rel="noopener noreferrer">
          Biomedical Sciences Research Center “Alexander Fleming”
        </a>
      </p>
    </footer>
  )
}
