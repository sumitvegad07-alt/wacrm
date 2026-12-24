'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { CustomField } from '@/types';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button, buttonVariants } from '@/components/ui/button';
import { ExternalLink, Loader2, X } from 'lucide-react';
import { isInvalidLinkValue, normalizeLinkValue } from '@/lib/custom-fields/link';
import { useAuth } from '@/hooks/use-auth';
import { useEffect } from 'react';
import { SearchableSelect } from '@/components/ui/searchable-select';

interface CustomFieldInputProps {
  field: CustomField;
  value: string;
  onChange: (val: string) => void;
  /**
   * Overrides the generic "Enter <field>..." prompt. Used by the automatic
   * codes module to say what will be filled in if the box is left empty, e.g.
   * "Auto (CUST-0318)", so nobody wonders whether a blank is allowed.
   */
  placeholder?: string;
}

export function CustomFieldInput({ field, value, onChange, placeholder }: CustomFieldInputProps) {
  const [uploading, setUploading] = useState(false);
  const [dynamicOptions, setDynamicOptions] = useState<{label: string, value: string}[]>([]);
  const [loadingDynamic, setLoadingDynamic] = useState(false);
  // Options added inline this session (persisted to the field definition below).
  const [addedChoices, setAddedChoices] = useState<string[]>([]);

  const supabase = createClient();
  const { account, isAdmin, isOwner } = useAuth();

  const options = field.field_options as { choices?: string[] } | undefined;

  // Calculate final choices: either dynamic options or static choices
  let choices = options?.choices || [];
  if (field.source_type === 'module' && dynamicOptions.length > 0) {
    choices = dynamicOptions.map(o => o.label);
  } else if (field.source_type !== 'module') {
    // Include any options added inline this session.
    choices = [...(options?.choices || []), ...addedChoices];
  }

  // Only admins/owners can extend a custom field's option list (custom_fields
  // UPDATE is admin-gated by RLS), and only for static (non-module) dropdowns.
  const canCreateOption = (isAdmin || isOwner) && field.source_type !== 'module';

  const createChoice = async (label: string): Promise<{ value: string; label: string } | null> => {
    const trimmed = label.trim();
    if (!trimmed) return null;
    const current = [...(options?.choices || []), ...addedChoices];
    if (current.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      return { value: trimmed, label: trimmed };
    }
    const nextChoices = [...current, trimmed];
    const { error } = await supabase
      .from('custom_fields')
      .update({ field_options: { ...(field.field_options as Record<string, unknown>), choices: nextChoices } })
      .eq('id', field.id);
    if (error) {
      toast.error(error.message || 'Could not add option');
      return null;
    }
    setAddedChoices((prev) => [...prev, trimmed]);
    return { value: trimmed, label: trimmed };
  };

  useEffect(() => {
    async function loadDynamicOptions() {
      if (field.source_type !== 'module' || !field.source_module || !account) return;
      
      setLoadingDynamic(true);
      let tableName = field.source_module;
      if (tableName === 'user') tableName = 'profiles';
      else if (!tableName.endsWith('s')) tableName += 's'; // e.g. product -> products, lead -> leads

      let query = supabase.from(tableName).select('*');
      
      // Profiles doesn't use account_id for tenancy isolation in this setup usually, but others do
      if (tableName !== 'profiles') {
        query = query.eq('account_id', account.id);
      }
      
      const { data, error } = await query;
      
      if (!error && data) {
        const mapped = data.map((row: any) => {
          let label = row.name || row.title || row.full_name || 'Unknown';
          return { label, value: row.id };
        });
        setDynamicOptions(mapped);
      }
      setLoadingDynamic(false);
    }
    
    loadDynamicOptions();
  }, [field.source_type, field.source_module, account, supabase]);

  if (field.field_type === 'checkbox') {
    return (
      <div className="flex items-center gap-2 mt-1">
        <Checkbox 
          checked={value === 'true'} 
          onCheckedChange={(checked) => onChange(checked ? 'true' : 'false')}
        />
        <span className="text-sm text-foreground">Yes</span>
      </div>
    );
  }

  if (field.field_type === 'dropdown') {
    return (
      <div className="relative">
        <SearchableSelect
          value={value}
          onChange={(val) => onChange(val)}
          options={choices.map(c => ({ label: c, value: c }))}
          placeholder={`Select ${field.field_name}...`}
          searchPlaceholder="Search options..."
          emptyMessage="No options available"
          createLabel={field.field_name?.toLowerCase() || 'option'}
          onCreateOption={canCreateOption ? createChoice : undefined}
        />
        {loadingDynamic && (
          <Loader2 className="size-4 animate-spin text-muted-foreground absolute right-8 top-2.5 pointer-events-none" />
        )}
      </div>
    );
  }

  if (field.field_type === 'radio') {
    if (loadingDynamic) return <div className="text-sm text-muted-foreground flex items-center gap-2 mt-1"><Loader2 className="size-3 animate-spin" /> Loading options...</div>;
    return (
      <div className="space-y-2 mt-1">
        {choices.map(c => (
          <label key={c} className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
            <input 
              type="radio" 
              name={`radio-${field.id}`} 
              value={c} 
              checked={value === c}
              onChange={(e) => onChange(e.target.value)}
              className="accent-primary"
            />
            {c}
          </label>
        ))}
      </div>
    );
  }

  if (field.field_type === 'multi-select') {
    if (loadingDynamic) return <div className="text-sm text-muted-foreground flex items-center gap-2 mt-1"><Loader2 className="size-3 animate-spin" /> Loading options...</div>;
    const selectedVals = value ? value.split(',').map(s => s.trim()) : [];
    return (
      <div className="space-y-2 mt-1 p-2 border border-border rounded-md bg-muted/30 max-h-48 overflow-y-auto">
        {choices.map(c => (
          <label key={c} className="flex items-center gap-2 text-sm text-foreground cursor-pointer hover:bg-muted/50 p-1 rounded-sm">
            <Checkbox 
              checked={selectedVals.includes(c)}
              onCheckedChange={(checked) => {
                let next = [...selectedVals];
                if (checked) next.push(c);
                else next = next.filter(v => v !== c);
                onChange(next.join(', '));
              }}
            />
            {c}
          </label>
        ))}
      </div>
    );
  }

  if (field.field_type === 'attachment' || field.field_type === 'camera') {
    const isCamera = field.field_type === 'camera';
    return (
      <div className="flex items-center gap-2">
        {value ? (
          <div className="flex items-center gap-2 flex-1 border border-border rounded-md px-3 py-1.5 bg-muted/50">
            <a href={value} target="_blank" rel="noopener noreferrer" className="text-sm text-primary hover:underline truncate max-w-[200px] flex items-center gap-1">
              {isCamera ? '📷 View Photo' : '📎 View Attachment'}
            </a>
            <Button type="button" variant="ghost" size="icon-sm" onClick={() => onChange('')} className="text-muted-foreground hover:text-red-400 ml-auto">
              <X className="size-3.5" />
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 w-full">
            <Input 
              type="file" 
              accept={isCamera ? "image/*" : undefined}
              capture={isCamera ? "environment" : undefined}
              disabled={uploading}
              className="cursor-pointer file:mr-2 file:rounded file:border-0 file:bg-primary/20 file:px-2 file:py-1 file:text-xs file:text-primary"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setUploading(true);
                const fileExt = file.name.split('.').pop();
                const fileName = `${Math.random().toString(36).substring(2)}-${Date.now()}.${fileExt}`;
                const { data, error } = await supabase.storage.from('custom-field-attachments').upload(fileName, file);
                
                if (error) {
                  toast.error('Failed to upload file. Ensure the "custom-field-attachments" bucket exists.');
                } else {
                  const { data: { publicUrl } } = supabase.storage.from('custom-field-attachments').getPublicUrl(fileName);
                  onChange(publicUrl);
                }
                setUploading(false);
              }}
            />
            {uploading && <Loader2 className="size-4 animate-spin text-muted-foreground shrink-0" />}
          </div>
        )}
      </div>
    );
  }

  /**
   * External Link. The box takes whatever the user pastes — people type
   * "ozzo.co.in" far more often than a full address — and an Open button
   * appears beside it the moment the value can actually be reached. The value
   * is stored exactly as typed; `normalizeLinkValue` is what every reader
   * (detail pages, the phone) then opens, so an old value saved before this
   * field type existed still works.
   */
  if (field.field_type === 'link') {
    const href = normalizeLinkValue(value);
    const badValue = isInvalidLinkValue(value);
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Input
            /**
             * Deliberately `text`, not `url`. A native url input refuses
             * "ozzo.co.in" at submit with a browser bubble — and a bare host
             * is exactly what people paste. `normalizeLinkValue` accepts it
             * and the message below is what reports a real mistake.
             */
            type="text"
            inputMode="url"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder || 'https://example.com'}
            aria-invalid={badValue || undefined}
          />
          {href && (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={`Open ${href}`}
              className={buttonVariants({ variant: 'outline', size: 'icon' })}
            >
              <ExternalLink className="size-4" />
              <span className="sr-only">Open link</span>
            </a>
          )}
        </div>
        {badValue && (
          <p className="text-xs text-destructive">
            That does not look like a web address. Try something like
            {' '}<span className="font-medium">https://example.com</span>.
          </p>
        )}
      </div>
    );
  }

  if (field.field_type === 'textarea') {
    return (
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder || `Enter ${field.field_name}...`}
      />
    );
  }

  let inputType = 'text';
  if (field.field_type === 'number') inputType = 'number';
  if (field.field_type === 'email') inputType = 'email';
  if (field.field_type === 'phone') inputType = 'tel';
  if (field.field_type === 'date') inputType = 'date';

  return (
    <Input
      type={inputType}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder || `Enter ${field.field_name}...`}
    />
  );
}
