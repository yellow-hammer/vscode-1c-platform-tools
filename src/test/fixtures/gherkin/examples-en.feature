Feature: Tags

Scenario Outline: First
    Given <value>

    @slow
    Examples:
        | value |
        | 1     |

Scenario Outline: Second
    Given <value>

    @fast
    Scenarios:
        | value |
        | 2     |

@issue#42 # @old
Scenario: Last
