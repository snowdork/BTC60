#!/usr/bin/env python3
"""Back up the checkout, systemd, or Docker database without stopping it."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

from reset_database import ROOT, deployment_options, reset_docker, reset_service


def copied_backup(info, copy_to):
    """Copy the backup path printed inside Docker onto a private host file."""
    saved = next((line.split(': ', 1)[1].strip()
                  for line in info.get('maintenance_stdout', '').splitlines()
                  if line.startswith('Backup saved: ')), '')
    if not saved.startswith('/'):
        raise ValueError('Docker backup did not report a container path to copy.')
    copy_to.mkdir(parents=True, exist_ok=True)
    destination = copy_to / Path(saved).name
    subprocess.run(['docker', 'cp', info['Id'] + ':' + saved, str(destination)], check=True)
    os.chmod(destination, 0o600)
    print(f'Copied backup to: {destination}')


def main(argv=None):
    """Dispatch a non-destructive backup to the selected runtime."""
    parser = argparse.ArgumentParser(description=__doc__)
    deployment_options(parser)
    parser.add_argument('--backup-dir', type=Path,
                        help='Destination directory. For Docker this is a path inside the container.')
    parser.add_argument('--copy-to', type=Path,
                        help='Docker only: copy the new backup into this host directory')
    args = parser.parse_args(argv)
    if args.container and args.runtime != 'docker':
        parser.error('--container requires the Docker runtime')
    if args.copy_to and args.runtime != 'docker':
        parser.error('--copy-to is only for the Docker runtime')
    extra = []
    if args.backup_dir:
        directory = args.backup_dir if args.runtime == 'docker' else args.backup_dir.expanduser().resolve()
        extra = ['--backup-dir', str(directory)]
    try:
        if args.runtime == 'service':
            reset_service(args, command_name='backup', extra_args=extra)
        elif args.runtime == 'docker':
            info = reset_docker(args, command_name='backup', extra_args=extra, capture=args.copy_to is not None)
            if args.copy_to:
                copied_backup(info, args.copy_to.expanduser().resolve())
        else:
            command = [sys.executable, str(ROOT / 'scripts/database.py'), 'backup', *extra]
            if args.db:
                command.extend(['--db', str(args.db)])
            subprocess.run(command, check=True)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f'Backup failed: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
