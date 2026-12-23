<?php
// This file is part of Moodle - https://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

namespace local_mcpbridge\local;

use DOMDocument;
use DOMElement;
use DOMXPath;
use HTML_QuickForm_element;
use HTML_QuickForm_group;
use HTML_QuickForm_select;
use moodle_exception;
use MoodleQuickForm;
use MoodleQuickForm_autocomplete;
use MoodleQuickForm_selectgroups;
use stdClass;

/**
 * The fields of an activity form: what a browser would submit, and how to change it by name.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class form_fields {
    /** Fields that the external functions take as parameters of their own. */
    private const PARAMETERS = ['name', 'introeditor', 'visible'];

    /** Form element types by the kind of value a caller gives for them. */
    private const KINDS = [
        'date_selector' => 'time',
        'date_time_selector' => 'time',
        'duration' => 'seconds',
        'modgrade' => 'grade',
        'editor' => 'html',
        'filemanager' => 'files',
        'filepicker' => 'files',
        'checkbox' => 'bool',
        'advcheckbox' => 'bool',
        'radio' => 'choice',
        'password' => 'secret',
        'passwordunmask' => 'secret',
        'text' => 'text',
        'textarea' => 'text',
        'float' => 'text',
        'url' => 'text',
        'filetypes' => 'filetypes',
    ];

    /** What to tell a caller whose value does not fit. */
    private const EXPECTED = [
        'time' => 'a Unix time, or 0 for none. The MCP tools also take ISO 8601 with an offset, such as 2026-03-01T17:00:00+05:30',
        'seconds' => 'a number of seconds',
        'grade' => 'the maximum grade, 0 for no grade, or the negative id of a scale',
        'files' => 'the item id of a draft file area',
        'bool' => '1 or 0',
        'count' => 'a number from 0 to 100',
    ];

    /** @var array[] by field name: kind, and the form elements that make up the field */
    private array $fields = [];

    /** @var array[] the choices of every drop-down list by field name: value => text */
    private array $lists = [];

    /** @var array what a browser would send for this form */
    private array $submission = [];

    /**
     * Reads the form.
     *
     * @param MoodleQuickForm $form with its current values set
     * @param string $html the form as rendered
     */
    public function __construct(private MoodleQuickForm $form, string $html) {
        $this->collect($form->_elements);
        $this->read_controls($html);
        $this->read_text();
    }

    /**
     * What a browser would send, with the changes made so far.
     *
     * @return array
     */
    public function submission(): array {
        if (empty($this->submission['completionusegrade'])) {
            // The browser hides this list and does not send it; Moodle would object to its first choice.
            $this->remove('completiongradeitemnumber');
        }
        return $this->submission;
    }

    /**
     * Names of the fields that hold a time.
     *
     * @return string[]
     */
    public function time_fields(): array {
        return array_keys(array_filter($this->fields, fn($field) => $field['kind'] === 'time'));
    }

    /**
     * Changes an option.
     *
     * @param string $name
     * @param string $value
     */
    public function set_option(string $name, string $value): void {
        if (in_array($name, self::PARAMETERS, true)) {
            $this->refuse_unknown($name);
        }
        $this->set($name, $value);
    }

    /**
     * Changes any field, including those that are parameters of their own.
     *
     * @param string $name
     * @param string $value
     */
    public function set(string $name, string $value): void {
        if (!isset($this->fields[$name])) {
            $this->refuse_unknown($name);
        }
        if ($this->is_locked($name)) {
            throw new moodle_exception('lockedoption', 'local_mcpbridge', '', $name);
        }
        switch ($this->fields[$name]['kind']) {
            case 'time':
                $this->set_time($name, $this->whole_number($name, $value, 0));
                break;
            case 'seconds':
                $this->put("{$name}[number]", $this->whole_number($name, $value, 0));
                $this->put("{$name}[timeunit]", 1);
                $this->put("{$name}[enabled]", 1);
                break;
            case 'grade':
                $this->set_grade($name, $this->whole_number($name, $value));
                break;
            case 'files':
                $this->put($name, $this->whole_number($name, $value, 1));
                break;
            case 'count':
                $this->put($name, $this->whole_number($name, $value, 0, 100));
                break;
            case 'bool':
                $this->set_bool($name, $value);
                break;
            case 'choice':
                $this->set_choice($name, $value);
                break;
            case 'html':
                $this->put("{$name}[text]", $value);
                break;
            case 'filetypes':
                $this->put("{$name}[filetypes]", $value);
                break;
            default:
                $this->set_text($name, $value);
        }
    }

    /**
     * Switches off every date that can be switched off.
     */
    public function clear_times(): void {
        foreach ($this->time_fields() as $name) {
            if ($this->is_optional($name) && !$this->is_locked($name)) {
                $this->set_time($name, 0);
            }
        }
    }

    /**
     * Sets the introduction, or part of it.
     *
     * @param string|null $text null to keep the text
     * @param int|null $format null to keep the format
     */
    public function set_intro(?string $text, ?int $format): void {
        if ($text !== null) {
            $this->put('introeditor[text]', $text);
        }
        if ($format !== null) {
            $this->put('introeditor[format]', $format);
        }
    }

    /**
     * Lists the options with their current values, each in the form that set_option() takes.
     *
     * @param stdClass $data values exported by the form
     * @return array[]
     */
    public function describe(stdClass $data): array {
        $described = [];
        foreach ($this->options() as $name => $field) {
            $option = [
                'name' => $name,
                'label' => $this->label($field),
                'kind' => $field['kind'],
            ];
            $value = $this->current_value($name, $data);
            if ($field['kind'] === 'choice' && !$this->takes_new_values($name)) {
                $choices = $this->choices($name);
                $option['choices'] = (object) $choices;
                // A list that is not in use, because of other settings, has no value.
                $hasvalue = !$choices || $this->is_multiple($name) || isset($choices[$value]);
            } else {
                $hasvalue = $field['kind'] !== 'secret';
            }
            if ($hasvalue) {
                $option['value'] = $value;
            }
            if ($this->is_locked($name)) {
                $option['locked'] = true;
            }
            $described[] = $option;
        }
        return $described;
    }

    /**
     * The text beside a field. Fields in a group often have none of their own.
     *
     * @param array $field
     * @return string
     */
    private function label(array $field): string {
        $element = $field['elements'][0];
        $label = $element->getLabel();
        if (!$label && in_array($element->getType(), ['checkbox', 'advcheckbox'], true)) {
            $label = $element->getText();
        }
        if (!$label && $field['group']) {
            $label = $field['group']->getLabel();
        }
        return trim(html_to_text((string) $label, 0, false));
    }

    /**
     * The fields a caller may change as options.
     *
     * @return array[]
     */
    private function options(): array {
        return array_diff_key($this->fields, array_flip(self::PARAMETERS));
    }

    /**
     * Refuses a name and says which there are.
     *
     * @param string $name
     * @return never
     */
    private function refuse_unknown(string $name): never {
        $available = implode(', ', array_keys($this->options()));
        throw new moodle_exception('unknownoption', 'local_mcpbridge', '', ['name' => $name, 'available' => $available]);
    }

    /**
     * Finds the fields among form elements, looking into groups.
     *
     * @param HTML_QuickForm_element[] $elements
     * @param HTML_QuickForm_group|null $group
     */
    private function collect(array $elements, ?HTML_QuickForm_group $group = null): void {
        foreach (array_values($elements) as $index => $element) {
            $name = (string) ($group ? $group->getElementName($index) : $element->getName());
            $kind = $this->kind($element, $name);
            if ($kind !== null && $name !== '') {
                $this->fields[$name]['kind'] = $kind;
                $this->fields[$name]['elements'][] = $element;
                $this->fields[$name]['group'] = $group;
            }
            // A maximum grade is one field, but it may ask in addition whether to rescale existing grades.
            if ($element instanceof HTML_QuickForm_group && ($kind === null || $kind === 'grade')) {
                $this->collect($element->getElements(), $element);
            }
        }
    }

    /**
     * The kind of value an element takes.
     *
     * @param HTML_QuickForm_element $element
     * @param string $name
     * @return string|null null if it is not a setting
     */
    private function kind(HTML_QuickForm_element $element, string $name): ?string {
        $type = $element->getType();
        if (str_contains($name, '[modgrade_') && !str_ends_with($name, '[modgrade_rescalegrades]')) {
            return null;
        }
        if (isset(self::KINDS[$type])) {
            return self::KINDS[$type];
        }
        if ($type === 'hidden' && str_ends_with($name, '_repeats')) {
            return 'count';
        }
        $ischoice = $element instanceof HTML_QuickForm_select || $element instanceof MoodleQuickForm_selectgroups;
        return $ischoice ? 'choice' : null;
    }

    /**
     * Whether Moodle would ignore a change to this field.
     *
     * @param string $name
     * @return bool
     */
    private function is_locked(string $name): bool {
        $field = $this->fields[$name];
        return $field['elements'][0]->isFrozen() || ($field['group'] && $field['group']->isFrozen());
    }

    /**
     * Reads the controls of the rendered form as a browser does when it submits.
     *
     * Disabled controls are read too: the form disables some to say that they keep their value.
     *
     * @param string $html
     */
    private function read_controls(string $html): void {
        $document = new DOMDocument();
        $document->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NOERROR | LIBXML_NOWARNING | LIBXML_PARSEHUGE);
        $xpath = new DOMXPath($document);
        foreach ($xpath->query('//input[@name] | //select[@name] | //textarea[@name]') as $control) {
            $name = $control->getAttribute('name');
            foreach ($this->control_values($control, $xpath) as $value) {
                $this->put($name, $value);
            }
            foreach ($xpath->query('.//option', $control) as $option) {
                $this->lists[preg_replace('/\[\]$/', '', $name)][$option->getAttribute('value')] = trim($option->textContent);
            }
        }
    }

    /**
     * The values one control submits.
     *
     * @param DOMElement $control
     * @param DOMXPath $xpath
     * @return string[]
     */
    private function control_values(DOMElement $control, DOMXPath $xpath): array {
        if ($control->nodeName === 'textarea') {
            return [$control->textContent];
        }
        if ($control->nodeName === 'select') {
            $selected = iterator_to_array($xpath->query('.//option[@selected]', $control));
            if (!$selected && !$control->hasAttribute('multiple')) {
                $selected = iterator_to_array($xpath->query('(.//option)[1]', $control));
            }
            return array_map(fn($option) => $option->getAttribute('value'), $selected);
        }
        $type = strtolower($control->getAttribute('type'));
        if (in_array($type, ['submit', 'button', 'image', 'reset', 'file'], true)) {
            return [];
        }
        if (in_array($type, ['checkbox', 'radio'], true) && !$control->hasAttribute('checked')) {
            return [];
        }
        return [$control->getAttribute('value')];
    }

    /**
     * Takes text from the form itself, because an HTML parser may normalise it.
     */
    private function read_text(): void {
        foreach ($this->fields as $name => $field) {
            $value = $field['elements'][0]->getValue();
            if ($field['kind'] === 'html' && isset($value['text'])) {
                $this->put("{$name}[text]", $value['text']);
            } else if (in_array($field['kind'], ['text', 'secret'], true) && $value !== null) {
                $this->put($name, (string) $value);
            }
        }
    }

    /**
     * Stores a submitted value under a name such as "a", "a[b]" or "a[]".
     *
     * @param string $name
     * @param mixed $value
     */
    private function put(string $name, mixed $value): void {
        $target = &$this->submission;
        foreach (self::path($name) as $key) {
            if (!is_array($target)) {
                $target = [];
            }
            if ($key === '') {
                $target = &$target[];
            } else {
                $target = &$target[$key];
            }
        }
        // Browsers send only text, and some checks in Moodle fail on numbers.
        $target = is_array($value) ? $value : (string) $value;
    }

    /**
     * Splits "a[b][c]" into its keys.
     *
     * @param string $name
     * @return string[]
     */
    private static function path(string $name): array {
        return explode('[', str_replace(']', '', $name));
    }

    /**
     * Sets a date by its parts, in the calendar the form uses.
     *
     * @param string $name
     * @param int $time
     */
    private function set_time(string $name, int $time): void {
        if ($time === 0) {
            if (!$this->is_optional($name)) {
                $this->reject($name, 'a Unix time');
            }
            $this->remove("{$name}[enabled]");
            return;
        }
        $date = \core_calendar\type_factory::get_calendar_instance()->timestamp_to_date_array($time);
        $years = array_keys($this->lists["{$name}[year]"] ?? []);
        if ($years && !in_array($date['year'], $years)) {
            // The form would drop the date without a word.
            $this->reject($name, 'a date from ' . min($years) . ' to ' . max($years) . ', the years that the form offers');
        }
        $parts = [
            'day' => $date['mday'],
            'month' => $date['mon'],
            'year' => $date['year'],
            'hour' => $date['hours'],
            'minute' => $date['minutes'],
            'enabled' => 1,
        ];
        foreach ($parts as $part => $value) {
            $this->put("{$name}[{$part}]", $value);
        }
    }

    /**
     * Whether a date can be switched off.
     *
     * @param string $name
     * @return bool
     */
    private function is_optional(string $name): bool {
        foreach ($this->fields[$name]['elements'][0]->getElements() as $part) {
            if ($part->getName() === 'enabled') {
                return true;
            }
        }
        return false;
    }

    /**
     * Sets a maximum grade or scale.
     *
     * @param string $name
     * @param int $grade
     */
    private function set_grade(string $name, int $grade): void {
        if ($grade === 0) {
            $this->put("{$name}[modgrade_type]", 'none');
        } else if ($grade < 0) {
            $this->put("{$name}[modgrade_type]", 'scale');
            $this->put("{$name}[modgrade_scale]", -$grade);
        } else {
            $this->put("{$name}[modgrade_type]", 'point');
            $this->put("{$name}[modgrade_point]", $grade);
        }
    }

    /**
     * Ticks or unticks a checkbox.
     *
     * @param string $name
     * @param string $value
     */
    private function set_bool(string $name, string $value): void {
        if (!in_array($value, ['0', '1'], true)) {
            $this->reject($name);
        }
        $element = $this->fields[$name]['elements'][0];
        if ($element->getType() === 'advcheckbox') {
            $this->put($name, $element->_values[(int) $value]);
        } else if ($value === '1') {
            $this->put($name, $element->getAttribute('value') ?? 1);
        } else {
            $this->remove($name);
        }
    }

    /**
     * Selects one of the choices, or several where the field allows that.
     *
     * @param string $name
     * @param string $value
     */
    private function set_choice(string $name, string $value): void {
        $multiple = $this->is_multiple($name);
        $values = $multiple ? array_filter(array_map('trim', explode(',', $value)), 'strlen') : [$value];
        if (!$this->takes_new_values($name)) {
            $choices = array_map('strval', array_keys($this->choices($name))) ?: [''];
            if (array_diff($values, $choices)) {
                $this->reject($name, ($multiple ? 'a comma-separated list of: ' : 'one of: ') . implode(', ', $choices));
            }
        }
        if ($multiple) {
            // Moodle's marker for an empty selection; without it the form would fall back to its default.
            $this->put($name, array_values($values) ?: '_qf__force_multiselect_submission');
        } else {
            $this->put($name, $value);
        }
    }

    /**
     * The choices of a field: value => text.
     *
     * @param string $name
     * @return string[]
     */
    private function choices(string $name): array {
        if ($this->fields[$name]['elements'][0]->getType() !== 'radio') {
            return $this->lists[$name] ?? [];
        }
        $choices = [];
        foreach ($this->fields[$name]['elements'] as $radio) {
            $choices[$radio->getValue()] = html_to_text((string) $radio->getText(), 0, false);
        }
        return $choices;
    }

    /**
     * Whether a field holds several values.
     *
     * @param string $name
     * @return bool
     */
    private function is_multiple(string $name): bool {
        $element = $this->fields[$name]['elements'][0];
        return $element->getType() !== 'radio' && $element->getMultiple();
    }

    /**
     * Whether a field accepts values that are not among its choices, as tags do.
     *
     * @param string $name
     * @return bool
     */
    private function takes_new_values(string $name): bool {
        $element = $this->fields[$name]['elements'][0];
        // The class has no accessor for this.
        return $element instanceof MoodleQuickForm_autocomplete
            && (fn() => $this->tags || $this->ajax)->call($element);
    }

    /**
     * Sets a text field. Moodle turns text in a number field into 0 without a word, so refuse it here.
     *
     * @param string $name
     * @param string $value
     */
    private function set_text(string $name, string $value): void {
        $type = $this->form->getCleanType($name, $value);
        $isnumber = in_array($type, [PARAM_INT, PARAM_FLOAT, PARAM_LOCALISEDFLOAT], true)
            || $this->fields[$name]['elements'][0]->getType() === 'float';
        if ($isnumber && $value !== '' && !is_numeric(unformat_float($value, true))) {
            $this->reject($name, 'a number');
        }
        $this->put($name, $value);
    }

    /**
     * Parses a whole number.
     *
     * @param string $name
     * @param string $value
     * @param int $min
     * @param int $max
     * @return int
     */
    private function whole_number(string $name, string $value, int $min = PHP_INT_MIN, int $max = PHP_INT_MAX): int {
        $number = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => $min, 'max_range' => $max]]);
        if ($number === false) {
            $this->reject($name);
        }
        return $number;
    }

    /**
     * Refuses a value.
     *
     * @param string $name
     * @param string|null $expected
     * @return never
     */
    private function reject(string $name, ?string $expected = null): never {
        $expected ??= self::EXPECTED[$this->fields[$name]['kind']];
        throw new moodle_exception('invalidoptionvalue', 'local_mcpbridge', '', ['name' => $name, 'expected' => $expected]);
    }

    /**
     * Takes a control out of the submission, as when a box is not ticked.
     *
     * @param string $name
     */
    private function remove(string $name): void {
        $path = self::path($name);
        $last = array_pop($path);
        $target = &$this->submission;
        foreach ($path as $key) {
            if (!isset($target[$key])) {
                return;
            }
            $target = &$target[$key];
        }
        unset($target[$last]);
    }

    /**
     * The current value of an option.
     *
     * @param string $name
     * @param stdClass $data values exported by the form
     * @return string|string[] a list of file names for files, text for everything else
     */
    private function current_value(string $name, stdClass $data): string|array {
        $value = (array) $data;
        foreach (self::path($name) as $key) {
            $value = $value[$key] ?? '';
        }
        switch ($this->fields[$name]['kind']) {
            case 'html':
                return file_rewrite_urls_to_pluginfile($value['text'], $value['itemid'] ?? 0);
            case 'files':
                return $this->draft_file_names((int) $value);
            case 'bool':
                return empty($value) ? '0' : '1';
            default:
                return is_array($value) ? implode(',', $value) : (string) $value;
        }
    }

    /**
     * Paths of the files in one of the user's draft areas.
     *
     * @param int $itemid
     * @return string[]
     */
    private function draft_file_names(int $itemid): array {
        global $USER;
        $context = \context_user::instance($USER->id);
        $files = get_file_storage()->get_area_files($context->id, 'user', 'draft', $itemid, 'filepath, filename', false);
        return array_values(array_map(fn($file) => $file->get_filepath() . $file->get_filename(), $files));
    }
}
