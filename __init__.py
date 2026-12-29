"""Advertise the Portal composer command in the Hermes slash menu."""

from hermes_sdk import Plugin

plugin = Plugin()


@plugin.command(
    "side",
    "Open Side Chat in Portal with Enter. Stop cancels the main task.",
    args_hint="[question]",
    argument_mode="text",
    busy_policy="dispatch",
)
def portal_hint(ctx, raw_args):
    return "Enable Side Chat in Hermes Desktop or Portal Webapp. For a terminal side question, use /btw <question>."
