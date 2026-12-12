from __future__ import annotations

from typing import Any

from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError, CommandParser

from apps.core.demo import create_demo_structure


class Command(BaseCommand):
    help = "Crea un ambiente dimostrativo (dati fittizi) per un utente esistente."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--email", required=True, help="Email dell'utente che ne diventa amministratore.")

    def handle(self, *args: Any, **options: Any) -> None:
        email = options["email"].strip().lower()
        user = User.objects.filter(username__iexact=email).first()
        if user is None:
            raise CommandError(f"Nessun utente con email {email}: registralo prima dall'applicazione.")
        structure = create_demo_structure(user)
        self.stdout.write(self.style.SUCCESS(f"Struttura dimostrativa creata: id={structure.pk} ({structure.name})"))
